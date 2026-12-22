import httpx2

from app.core.config import get_settings

_BASE_URL = "https://api.openai.com/v1"
_TIMEOUT_SECONDS = 30.0


def embed_texts(texts: list[str]) -> list[list[float]]:
    """Embed `texts` in one call to OpenAI's embeddings endpoint.

    Returns one vector per input text, in input order. Raises
    httpx2.HTTPStatusError on a non-2xx response - the caller (the ingest
    endpoint) lets that propagate as a 500 so the worker's job-retry policy
    treats it as a transient failure, not a terminal one.
    """
    settings = get_settings()
    with httpx2.Client(base_url=_BASE_URL, timeout=_TIMEOUT_SECONDS) as client:
        response = client.post(
            "/embeddings",
            json={"model": settings.openai_embedding_model, "input": texts},
            headers={"Authorization": f"Bearer {settings.openai_api_key}"},
        )
        response.raise_for_status()
        data = response.json()["data"]
        # The API is documented to return `data` in input order already, but
        # sorting by its own `index` field is one line and makes "in input
        # order" an invariant of this function rather than an assumption
        # about a response we don't control.
        ordered = sorted(data, key=lambda item: item["index"])
        return [item["embedding"] for item in ordered]
