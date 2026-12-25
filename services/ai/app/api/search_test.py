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


@pytest.fixture(autouse=True)
def _no_real_qdrant_or_openai_calls(mocker):
    # Mock the functions used by the search endpoint
    mocker.patch("app.api.search.embed_texts", return_value=[[0.1, 0.2]])
    mocker.patch("app.api.search.search_chunks", return_value=[])


client = TestClient(app)


def test_search_endpoint_rejects_missing_internal_secret():
    response = client.post(
        "/internal/search",
        headers={"X-Internal-Secret": ""},
        json={"query": "q", "owner_id": "u1", "workspace_id": "w1"},
    )
    assert response.status_code == 401


def test_search_endpoint_embeds_query_and_forwards_filters(mocker):
    embed_spy = mocker.patch("app.api.search.embed_texts", return_value=[[0.1, 0.2]])
    search_spy = mocker.patch("app.api.search.search_chunks", return_value=[])
    response = client.post(
        "/internal/search",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        json={
            "query": "q",
            "owner_id": "u1",
            "workspace_id": "w1",
            "source_type": "note",
            "limit": 7,
        },
    )
    assert response.status_code == 200
    assert response.json() == {"results": []}
    embed_spy.assert_called_once_with(["q"])
    search_spy.assert_called_once_with([0.1, 0.2], "u1", "w1", "note", 7)


def test_search_endpoint_defaults_limit_to_ten(mocker):
    mocker.patch("app.api.search.embed_texts", return_value=[[0.1]])
    search_spy = mocker.patch("app.api.search.search_chunks", return_value=[])
    client.post(
        "/internal/search",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        json={"query": "q", "owner_id": "u1", "workspace_id": "w1"},
    )
    search_spy.assert_called_once_with([0.1], "u1", "w1", None, 10)
