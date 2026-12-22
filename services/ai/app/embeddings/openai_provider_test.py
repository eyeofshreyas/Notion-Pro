import httpx2
import pytest

from app.core.config import get_settings
from app.embeddings.openai_provider import embed_texts


@pytest.fixture(autouse=True)
def _settings_with_known_config(monkeypatch):
    monkeypatch.setenv("QDRANT_URL", "http://localhost:6333")
    monkeypatch.setenv("INTERNAL_SERVICE_SECRET", "secret")
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("OPENAI_CHAT_MODEL", "gpt-x")
    monkeypatch.setenv("OPENAI_EMBEDDING_MODEL", "embed-x")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


class _FakeResponse:
    def __init__(self, status_code, payload=None):
        self.status_code = status_code
        self._payload = payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx2.HTTPStatusError(
                "error", request=None, response=httpx2.Response(self.status_code)
            )

    def json(self):
        return self._payload


class _FakeClient:
    def __init__(self, response, captured):
        self._response = response
        self._captured = captured

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def post(self, path, json, headers):
        self._captured["path"] = path
        self._captured["json"] = json
        self._captured["headers"] = headers
        return self._response


def test_embed_texts_returns_vectors_in_input_order(monkeypatch):
    captured = {}
    # Response data deliberately out of order - embed_texts must sort by
    # each item's own `index`, not trust response array order.
    payload = {
        "data": [
            {"index": 1, "embedding": [0.2, 0.2]},
            {"index": 0, "embedding": [0.1, 0.1]},
        ]
    }
    fake_response = _FakeResponse(200, payload)
    monkeypatch.setattr(
        "app.embeddings.openai_provider.httpx2.Client",
        lambda base_url, timeout: _FakeClient(fake_response, captured),
    )

    result = embed_texts(["a", "b"])

    assert result == [[0.1, 0.1], [0.2, 0.2]]
    assert captured["json"]["model"] == "embed-x"
    assert captured["json"]["input"] == ["a", "b"]
    assert captured["headers"]["Authorization"] == "Bearer test-key"


def test_embed_texts_raises_on_non_2xx_response(monkeypatch):
    fake_response = _FakeResponse(500, {})
    monkeypatch.setattr(
        "app.embeddings.openai_provider.httpx2.Client",
        lambda base_url, timeout: _FakeClient(fake_response, {}),
    )

    with pytest.raises(httpx2.HTTPStatusError):
        embed_texts(["a"])
