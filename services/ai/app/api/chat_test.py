import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app

settings = None


@pytest.fixture(autouse=True)
def _settings_with_known_secret(monkeypatch):
    monkeypatch.setenv("QDRANT_URL", "http://localhost:6333")
    monkeypatch.setenv("INTERNAL_SERVICE_SECRET", "correct-secret")
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("OPENAI_CHAT_MODEL", "gpt-x")
    monkeypatch.setenv("OPENAI_EMBEDDING_MODEL", "embed-x")
    get_settings.cache_clear()
    global settings
    settings = get_settings()
    yield
    get_settings.cache_clear()


client = TestClient(app)


def test_chat_endpoint_rejects_missing_internal_secret():
    response = client.post(
        "/internal/chat",
        headers={"X-Internal-Secret": ""},
        json={
            "query": "q", "owner_id": "u1", "workspace_id": "w1",
            "scope": {"type": "workspace"}, "history": [],
        },
    )
    assert response.status_code == 401


def test_chat_endpoint_calls_build_answer_and_returns_its_result(mocker):
    build_spy = mocker.patch(
        "app.api.chat.build_answer",
        return_value={"answer": "hi", "citations": []},
    )
    response = client.post(
        "/internal/chat",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        json={
            "query": "q", "owner_id": "u1", "workspace_id": "w1",
            "scope": {"type": "selected_sources", "source_ids": ["s1"]},
            "history": [{"role": "user", "content": "earlier"}],
        },
    )
    assert response.status_code == 200
    assert response.json() == {"answer": "hi", "citations": []}
    build_spy.assert_called_once_with(
        "q", "u1", "w1",
        {"type": "selected_sources", "source_ids": ["s1"]},
        [{"role": "user", "content": "earlier"}],
    )
