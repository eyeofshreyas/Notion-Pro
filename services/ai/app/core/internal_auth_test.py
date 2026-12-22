import pytest
from fastapi import HTTPException

from app.core.config import get_settings
from app.core.internal_auth import require_internal_secret


@pytest.fixture(autouse=True)
def _settings_with_known_secret(monkeypatch):
    monkeypatch.setenv("QDRANT_URL", "http://localhost:6333")
    monkeypatch.setenv("INTERNAL_SERVICE_SECRET", "correct-secret")
    monkeypatch.setenv("OPENAI_API_KEY", "k")
    monkeypatch.setenv("OPENAI_CHAT_MODEL", "gpt-x")
    monkeypatch.setenv("OPENAI_EMBEDDING_MODEL", "embed-x")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_allows_request_with_correct_secret():
    assert require_internal_secret(x_internal_secret="correct-secret") is None


def test_rejects_request_with_wrong_secret():
    with pytest.raises(HTTPException) as exc_info:
        require_internal_secret(x_internal_secret="wrong-secret")
    assert exc_info.value.status_code == 401
