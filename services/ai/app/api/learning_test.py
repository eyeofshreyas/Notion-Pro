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


# raise_server_exceptions=False: the third test below asserts on the 500
# response FastAPI's default exception handler produces for an unhandled
# ValueError, rather than letting TestClient re-raise it into the test.
client = TestClient(app, raise_server_exceptions=False)

_REQUEST_BODY = {
    "source_type": "note",
    "owner_id": "u1",
    "workspace_id": "w1",
    "source_id": "n1",
    "content": "x",
}


def test_summarize_endpoint_rejects_missing_internal_secret():
    response = client.post(
        "/internal/summarize",
        headers={"X-Internal-Secret": ""},
        json=_REQUEST_BODY,
    )
    assert response.status_code == 401


def test_summarize_endpoint_calls_generate_summary_and_returns_its_result(mocker):
    gen_spy = mocker.patch(
        "app.api.learning.generate_summary", return_value={"content": "a summary"}
    )
    response = client.post(
        "/internal/summarize",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        json=_REQUEST_BODY,
    )
    assert response.status_code == 200
    assert response.json() == {"content": "a summary"}
    gen_spy.assert_called_once_with("note", "u1", "w1", "n1", "x")


def test_summarize_endpoint_returns_500_when_generate_summary_raises(mocker):
    mocker.patch(
        "app.api.learning.generate_summary",
        side_effect=ValueError("bad response"),
    )
    response = client.post(
        "/internal/summarize",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        json=_REQUEST_BODY,
    )
    assert response.status_code == 500


def test_flashcards_endpoint_calls_generate_flashcards_and_returns_its_result(mocker):
    gen_spy = mocker.patch(
        "app.api.learning.generate_flashcards",
        return_value={"cards": [{"front": "Q", "back": "A"}]},
    )
    response = client.post(
        "/internal/flashcards",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        json=_REQUEST_BODY,
    )
    assert response.status_code == 200
    assert response.json() == {"cards": [{"front": "Q", "back": "A"}]}
    gen_spy.assert_called_once_with("note", "u1", "w1", "n1", "x")


def test_quiz_endpoint_calls_generate_quiz_and_returns_its_result(mocker):
    gen_spy = mocker.patch(
        "app.api.learning.generate_quiz",
        return_value={"questions": [{"question": "Q?", "answer": "A"}]},
    )
    response = client.post(
        "/internal/quiz",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        json=_REQUEST_BODY,
    )
    assert response.status_code == 200
    assert response.json() == {"questions": [{"question": "Q?", "answer": "A"}]}
    gen_spy.assert_called_once_with("note", "u1", "w1", "n1", "x")


def test_concepts_endpoint_calls_generate_concepts_and_returns_its_result(mocker):
    gen_spy = mocker.patch(
        "app.api.learning.generate_concepts",
        return_value={"concepts": [{"term": "T", "explanation": "E"}]},
    )
    response = client.post(
        "/internal/concepts",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        json=_REQUEST_BODY,
    )
    assert response.status_code == 200
    assert response.json() == {"concepts": [{"term": "T", "explanation": "E"}]}
    gen_spy.assert_called_once_with("note", "u1", "w1", "n1", "x")
