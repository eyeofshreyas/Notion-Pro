import httpx2

from app.core.config import get_settings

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


def embed_texts(texts: list[str]) -> list[list[float]]:
    """Embed `texts` against OpenAI's embeddings endpoint.

    Splits `texts` into batches of at most `_MAX_BATCH_SIZE` items, makes one
    HTTP call per batch, and concatenates the results back together in the
    original input order. Returns one vector per input text, in input
    order. Raises httpx2.HTTPStatusError on a non-2xx response - the caller
    (the ingest endpoint) lets that propagate as a 500 so the worker's
    job-retry policy treats it as a transient failure, not a terminal one.
    """
    settings = get_settings()
    vectors: list[list[float]] = []
    with httpx2.Client(base_url=_BASE_URL, timeout=_TIMEOUT_SECONDS) as client:
        for start in range(0, len(texts), _MAX_BATCH_SIZE):
            batch = texts[start : start + _MAX_BATCH_SIZE]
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
