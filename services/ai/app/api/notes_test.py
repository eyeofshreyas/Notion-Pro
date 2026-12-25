import httpx2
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
    # Every test in this file goes through the real FastAPI routes, so
    # without this the ingest pipeline's own calls (delete-before-upsert,
    # embed, upsert) would reach out to a real Qdrant/OpenAI that isn't
    # running in CI. Individual tests override any of these with their own
    # mocker.patch call when they need to assert on call order/arguments.
    mocker.patch("app.api.notes.delete_source_vectors", return_value=None)
    mocker.patch("app.api.notes.upsert_chunks", return_value=None)
    mocker.patch(
        "app.api.notes.embed_texts",
        side_effect=lambda texts: [[0.0] * 1536 for _ in texts],
    )


client = TestClient(app)


def test_ingest_endpoint_rejects_missing_internal_secret():
    response = client.post(
        "/internal/notes/ingest",
        headers={"X-Internal-Secret": ""},
        json={
            "note_id": "n1",
            "owner_id": "u1",
            "workspace_id": "w1",
            "title": "A",
            "plain_text": "hello",
        },
    )
    assert response.status_code == 401


def test_ingest_returns_zero_chunks_and_deletes_vectors_for_blank_content(mocker):
    delete_spy = mocker.patch("app.api.notes.delete_source_vectors", return_value=None)
    upsert_spy = mocker.patch("app.api.notes.upsert_chunks", return_value=None)
    response = client.post(
        "/internal/notes/ingest",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        json={
            "note_id": "n1",
            "owner_id": "u1",
            "workspace_id": "w1",
            "title": "A",
            "plain_text": "   ",
        },
    )
    assert response.status_code == 200
    assert response.json() == {"chunk_count": 0}
    delete_spy.assert_called_once_with("n1")
    upsert_spy.assert_not_called()


def test_ingest_chunks_embeds_and_upserts_nonblank_content():
    response = client.post(
        "/internal/notes/ingest",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        json={
            "note_id": "n1",
            "owner_id": "u1",
            "workspace_id": "w1",
            "title": "A",
            "plain_text": "hello world",
        },
    )
    assert response.status_code == 200
    assert response.json() == {"chunk_count": 1}


def test_ingest_maps_a_deterministic_4xx_from_embed_texts_to_422(mocker):
    mocker.patch(
        "app.api.notes.embed_texts",
        side_effect=httpx2.HTTPStatusError(
            "e", request=None, response=httpx2.Response(400)
        ),
    )
    response = client.post(
        "/internal/notes/ingest",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        json={
            "note_id": "n1",
            "owner_id": "u1",
            "workspace_id": "w1",
            "title": "A",
            "plain_text": "hello",
        },
    )
    assert response.status_code == 422


def test_delete_vectors_endpoint_returns_200_when_delete_source_vectors_succeeds():
    # Covers both a normal delete and the "collection doesn't exist yet"
    # no-op case: delete_source_vectors already treats Qdrant's 404 as a
    # successful no-op and returns normally, so the endpoint can't tell the
    # two apart - and doesn't need to.
    response = client.delete(
        "/internal/notes/n1/vectors",
        headers={"X-Internal-Secret": settings.internal_service_secret},
    )
    assert response.status_code == 200
    assert response.json() == {"deleted": True}


def test_delete_vectors_endpoint_propagates_a_genuine_qdrant_failure(mocker):
    # A real failure (Qdrant down, 5xx, etc.) must not be swallowed into a
    # false "deleted": true - it has to reach the Node caller as an error so
    # the trashed note's vectors get retried instead of staying live forever.
    mocker.patch(
        "app.api.notes.delete_source_vectors",
        side_effect=httpx2.HTTPStatusError(
            "qdrant down", request=None, response=httpx2.Response(500)
        ),
    )
    with pytest.raises(httpx2.HTTPStatusError):
        client.delete(
            "/internal/notes/n1/vectors",
            headers={"X-Internal-Secret": settings.internal_service_secret},
        )
