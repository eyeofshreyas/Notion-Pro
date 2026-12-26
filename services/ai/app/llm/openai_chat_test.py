import httpx2
import pytest

from app.core.config import get_settings
from app.llm.openai_chat import generate_chat_completion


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


def _patch_post_capturing(monkeypatch, captured):
    """Patch httpx2.Client to capture POST request details in the given dict."""
    class _FakeClient:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, path, json, headers):
            captured["path"] = path
            captured["json"] = json
            captured["headers"] = headers
            return _FakeResponse(
                200,
                {"choices": [{"message": {"content": '{"answer": "hi"}'}}]},
            )

    monkeypatch.setattr(
        "app.llm.openai_chat.httpx2.Client", lambda **kw: _FakeClient()
    )


def test_generate_chat_completion_raises_when_api_key_missing(monkeypatch):
    # An empty value (not an unset/missing one) - `openai_api_key` is a
    # required field with no default on Settings, so fully removing the env
    # var raises pydantic's own ValidationError out of get_settings() before
    # this function ever runs, instead of the RuntimeError this test means to
    # exercise. Same convention embed_texts's own missing-key test already
    # uses for the same reason.
    monkeypatch.setenv("OPENAI_API_KEY", "")
    get_settings.cache_clear()
    with pytest.raises(RuntimeError, match="AI provider not configured"):
        generate_chat_completion([{"role": "user", "content": "hi"}])


def test_generate_chat_completion_posts_model_messages_and_json_mode(monkeypatch):
    captured = {}
    _patch_post_capturing(monkeypatch, captured)

    result = generate_chat_completion([{"role": "user", "content": "hi"}])

    assert result == '{"answer": "hi"}'
    assert captured["path"] == "/chat/completions"
    assert captured["json"]["model"] == "gpt-x"
    assert captured["json"]["messages"] == [{"role": "user", "content": "hi"}]
    assert captured["json"]["response_format"] == {"type": "json_object"}
    assert captured["json"]["max_tokens"] == 800
    assert captured["headers"]["Authorization"] == "Bearer test-key"


def test_generate_chat_completion_uses_default_max_tokens_when_not_given(monkeypatch):
    captured = {}
    _patch_post_capturing(monkeypatch, captured)

    generate_chat_completion([{"role": "user", "content": "hi"}])

    assert captured["json"]["max_tokens"] == 800


def test_generate_chat_completion_forwards_explicit_max_output_tokens(monkeypatch):
    captured = {}
    _patch_post_capturing(monkeypatch, captured)

    messages = [{"role": "user", "content": "hi"}]
    generate_chat_completion(messages, max_output_tokens=1500)

    assert captured["json"]["max_tokens"] == 1500


def test_generate_chat_completion_raises_http_status_error_on_failure(monkeypatch):
    class _FakeClient:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, path, json, headers):
            return _FakeResponse(500, {})

    monkeypatch.setattr(
        "app.llm.openai_chat.httpx2.Client", lambda **kw: _FakeClient()
    )

    with pytest.raises(httpx2.HTTPStatusError):
        generate_chat_completion([{"role": "user", "content": "hi"}])
