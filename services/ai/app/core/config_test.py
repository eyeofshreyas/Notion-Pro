import pytest
from pydantic import ValidationError

from app.core.config import get_settings


def test_get_settings_raises_when_required_var_missing(monkeypatch):
    monkeypatch.delenv("QDRANT_URL", raising=False)
    get_settings.cache_clear()
    with pytest.raises(ValidationError):
        get_settings()


def test_get_settings_reads_required_vars(monkeypatch):
    monkeypatch.setenv("QDRANT_URL", "http://localhost:6333")
    monkeypatch.setenv("INTERNAL_SERVICE_SECRET", "c")
    monkeypatch.setenv("OPENAI_API_KEY", "k")
    monkeypatch.setenv("OPENAI_CHAT_MODEL", "gpt-x")
    monkeypatch.setenv("OPENAI_EMBEDDING_MODEL", "embed-x")
    get_settings.cache_clear()
    assert get_settings().qdrant_url == "http://localhost:6333"
