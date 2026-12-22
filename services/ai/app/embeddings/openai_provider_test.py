import httpx2
import pytest

from app.core.config import get_settings
from app.embeddings.openai_provider import (
    _MAX_BATCH_CHARS,
    _MAX_BATCH_SIZE,
    embed_texts,
)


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


class _BatchFakeClient:
    """Fake client that answers each POST from its own batch, so a test can
    assert on how many requests were made and feed back a per-batch index
    without needing a real multi-response queue."""

    def __init__(self, captured_batches):
        self._captured_batches = captured_batches

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def post(self, path, json, headers):
        batch = json["input"]
        self._captured_batches.append(batch)
        payload = {
            "data": [
                # text looks like "text-<global index>" - echo that index
                # back as the embedding so order can be checked directly.
                {"index": i, "embedding": [float(text.split("-")[1])]}
                for i, text in enumerate(batch)
            ]
        }
        return _FakeResponse(200, payload)


def test_embed_texts_batches_large_inputs_into_multiple_requests(monkeypatch):
    texts = [f"text-{i}" for i in range(_MAX_BATCH_SIZE + 5)]
    captured_batches: list[list[str]] = []
    monkeypatch.setattr(
        "app.embeddings.openai_provider.httpx2.Client",
        lambda base_url, timeout: _BatchFakeClient(captured_batches),
    )

    result = embed_texts(texts)

    assert len(captured_batches) == 2
    assert len(captured_batches[0]) == _MAX_BATCH_SIZE
    assert len(captured_batches[1]) == 5
    assert result == [[float(i)] for i in range(len(texts))]


def test_embed_texts_splits_batches_once_character_budget_is_exceeded(monkeypatch):
    # Well under _MAX_BATCH_SIZE by count, but each text is big enough that
    # three of them together exceed _MAX_BATCH_CHARS - the character budget
    # must flush a batch on its own, independent of the item-count cap.
    big_text_len = (_MAX_BATCH_CHARS // 2) + 1
    texts = [f"text-{i}-" + ("x" * big_text_len) for i in range(3)]
    captured_batches: list[list[str]] = []
    monkeypatch.setattr(
        "app.embeddings.openai_provider.httpx2.Client",
        lambda base_url, timeout: _BatchFakeClient(captured_batches),
    )

    result = embed_texts(texts)

    assert len(captured_batches) == 3
    assert all(len(batch) == 1 for batch in captured_batches)
    assert result == [[float(i)] for i in range(len(texts))]


def test_embed_texts_sends_a_single_over_budget_text_alone(monkeypatch):
    # A single text longer than the whole character budget must still go
    # out by itself rather than being dropped or looping forever.
    huge_text = "text-0-" + ("x" * (_MAX_BATCH_CHARS + 1000))
    texts = [huge_text, "text-1-small"]
    captured_batches: list[list[str]] = []
    monkeypatch.setattr(
        "app.embeddings.openai_provider.httpx2.Client",
        lambda base_url, timeout: _BatchFakeClient(captured_batches),
    )

    result = embed_texts(texts)

    assert len(captured_batches) == 2
    assert captured_batches[0] == [huge_text]
    assert captured_batches[1] == ["text-1-small"]
    assert result == [[0.0], [1.0]]


def test_embed_texts_raises_a_clear_error_when_api_key_is_unset(monkeypatch):
    # A blank OPENAI_API_KEY would otherwise produce a malformed "Bearer "
    # header, which httpx2 rejects client-side as a cryptic
    # LocalProtocolError before ever reaching OpenAI. This must be caught
    # and replaced with a clear, loggable error instead - no HTTP call
    # should even be attempted.
    monkeypatch.setenv("OPENAI_API_KEY", "")
    get_settings.cache_clear()

    def _unexpected_client(*args, **kwargs):
        raise AssertionError("no HTTP client should be constructed")

    monkeypatch.setattr(
        "app.embeddings.openai_provider.httpx2.Client", _unexpected_client
    )

    with pytest.raises(RuntimeError, match="OPENAI_API_KEY"):
        embed_texts(["hello"])
