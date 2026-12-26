import logging

import httpx2

from app.core.config import get_settings

logger = logging.getLogger(__name__)

_BASE_URL = "https://api.openai.com/v1"

# Longer than embeddings/openai_provider.py's 30s: a full chat completion is
# slower than a batch embedding call, and this call has no fallback path if
# cut off early (unlike search, chat has nothing to degrade to).
_TIMEOUT_SECONDS = 60.0

# ponytail: 800 is this phase's whole "token/cost limit" per plan.md §11 -
# a fixed cap, not a tuned value, and not per-user metered yet. Callers that
# need more (flashcards/concepts) pass an explicit override; everyone else
# gets this default.
def generate_chat_completion(messages: list[dict], max_output_tokens: int = 800) -> str:
    """Call OpenAI's chat-completions endpoint in JSON mode and return the
    first choice's raw message content (a JSON-mode string - parsing it is
    the caller's job).

    Raises RuntimeError if OPENAI_API_KEY is unset - same rationale as
    embed_texts: an empty key would otherwise produce a malformed "Bearer "
    header, which httpx2 rejects client-side before ever reaching OpenAI.
    Raises httpx2.HTTPStatusError on a non-2xx response; the caller
    distinguishes terminal vs retryable failures itself, same contract
    embed_texts already uses.
    """
    settings = get_settings()
    if not settings.openai_api_key:
        logger.error(
            "OPENAI_API_KEY is not configured; cannot generate chat completion"
        )
        raise RuntimeError("AI provider not configured: missing OPENAI_API_KEY")

    with httpx2.Client(base_url=_BASE_URL, timeout=_TIMEOUT_SECONDS) as client:
        response = client.post(
            "/chat/completions",
            json={
                "model": settings.openai_chat_model,
                "messages": messages,
                "max_tokens": max_output_tokens,
                "response_format": {"type": "json_object"},
            },
            headers={"Authorization": f"Bearer {settings.openai_api_key}"},
        )
        response.raise_for_status()
        return response.json()["choices"][0]["message"]["content"]
