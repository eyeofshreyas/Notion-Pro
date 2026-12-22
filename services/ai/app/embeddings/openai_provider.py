import logging

import httpx2

from app.core.config import get_settings

logger = logging.getLogger(__name__)

_BASE_URL = "https://api.openai.com/v1"
_TIMEOUT_SECONDS = 30.0

# OpenAI's embeddings endpoint documents a limit of ~2048 input items per
# request. A large document can produce far more chunks than that (e.g. a
# 20MB text file at the default chunk size), and an oversized single
# request gets a deterministic 400 from OpenAI - not a transient failure,
# but nothing distinguishes it as such downstream, so it becomes a
# poison-pill job that retries forever. Batching avoids ever building a
# too-large request in the first place.
_MAX_BATCH_SIZE = 2048

# Item count alone doesn't bound a batch: OpenAI's real per-request
# constraint is also a TOKEN budget, and 2048 chunks at this codebase's
# default 1000-character chunk size can total far more tokens than a
# single request allows. This is a character-count proxy for that token
# budget (roughly 4 chars/token for English text, with headroom) chosen to
# avoid adding a `tiktoken` dependency just to count tokens exactly - this
# repo's established convention (Tasks 1-6) is to avoid a new dependency
# when a simpler bound suffices.
_MAX_BATCH_CHARS = 300_000


def _batch_texts(
    texts: list[str], max_items: int, max_chars: int
) -> list[list[str]]:
    """Group `texts` into ordered batches, flushing whenever adding the next
    text would push the current batch over `max_items` or `max_chars`.

    A single text that is itself over `max_chars` is never dropped or split
    here - it goes out alone in its own batch (the next text then starts a
    fresh batch instead of being appended to an already-oversized one).
    """
    batches: list[list[str]] = []
    current: list[str] = []
    current_chars = 0
    for text in texts:
        if current and (
            len(current) >= max_items or current_chars + len(text) > max_chars
        ):
            batches.append(current)
            current = []
            current_chars = 0
        current.append(text)
        current_chars += len(text)
    if current:
        batches.append(current)
    return batches


def embed_texts(texts: list[str]) -> list[list[float]]:
    """Embed `texts` against OpenAI's embeddings endpoint.

    Splits `texts` into batches bounded by both `_MAX_BATCH_SIZE` items and
    `_MAX_BATCH_CHARS` characters, makes one HTTP call per batch, and
    concatenates the results back together in the original input order.
    Returns one vector per input text, in input order. Raises
    httpx2.HTTPStatusError on a non-2xx response - the caller (the ingest
    endpoint) distinguishes a terminal 4xx from a retryable failure itself.
    Raises RuntimeError if OPENAI_API_KEY is unset - an empty key would
    otherwise produce a malformed "Bearer " header, which httpx2 rejects
    client-side as a cryptic LocalProtocolError before ever reaching OpenAI.
    Treated as retryable (not wrapped as a terminal 422) since a missing key
    is a deployment issue an operator can fix while jobs are queued/retrying,
    same as a real 401 from OpenAI itself.
    """
    settings = get_settings()
    if not settings.openai_api_key:
        logger.error("OPENAI_API_KEY is not configured; cannot embed text")
        raise RuntimeError("AI provider not configured: missing OPENAI_API_KEY")
    vectors: list[list[float]] = []
    with httpx2.Client(base_url=_BASE_URL, timeout=_TIMEOUT_SECONDS) as client:
        for batch in _batch_texts(texts, _MAX_BATCH_SIZE, _MAX_BATCH_CHARS):
            response = client.post(
                "/embeddings",
                json={"model": settings.openai_embedding_model, "input": batch},
                headers={"Authorization": f"Bearer {settings.openai_api_key}"},
            )
            response.raise_for_status()
            data = response.json()["data"]
            # The API is documented to return `data` in input order already,
            # but sorting by its own `index` field is one line and makes "in
            # input order" an invariant of this function rather than an
            # assumption about a response we don't control. The index is
            # relative to this batch, so this only ever reorders within a
            # single batch's slice of `vectors`.
            ordered = sorted(data, key=lambda item: item["index"])
            vectors.extend(item["embedding"] for item in ordered)
    return vectors
