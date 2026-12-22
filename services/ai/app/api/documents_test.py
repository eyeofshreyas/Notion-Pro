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
    mocker.patch("app.api.documents.delete_document_vectors", return_value=None)
    mocker.patch("app.api.documents.upsert_chunks", return_value=None)
    mocker.patch(
        "app.api.documents.embed_texts",
        side_effect=lambda texts: [[0.0] * 1536 for _ in texts],
    )


client = TestClient(app)


def test_ingest_endpoint_rejects_missing_internal_secret():
    # FastAPI's own validation rejects a Header(...) that is entirely absent
    # with a 422 before require_internal_secret's compare_digest check ever
    # runs (confirmed against this repo's actual internal_auth.py, which
    # Task 5's own review already noted as a spec nuance, not a defect).
    # An explicitly-empty secret is what actually exercises the 401 path
    # this test is named for, so that's what's sent here.
    response = client.post(
        "/internal/documents/ingest",
        headers={"X-Internal-Secret": ""},
        files={"file": ("a.txt", b"hello", "text/plain")},
        data={
            "document_id": "d1",
            "owner_id": "u1",
            "workspace_id": "w1",
            "mime_type": "text/plain",
            "title": "A",
        },
    )
    assert response.status_code == 401


def test_ingest_endpoint_returns_422_for_unextractable_content():
    response = client.post(
        "/internal/documents/ingest",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        files={"file": ("a.txt", b"   ", "text/plain")},
        data={
            "document_id": "d1",
            "owner_id": "u1",
            "workspace_id": "w1",
            "mime_type": "text/plain",
            "title": "A",
        },
    )
    assert response.status_code == 422


def test_delete_vectors_endpoint_is_idempotent():
    response = client.delete(
        "/internal/documents/d1/vectors",
        headers={"X-Internal-Secret": settings.internal_service_secret},
    )
    assert response.status_code == 200
    assert response.json() == {"deleted": True}


def test_delete_vectors_endpoint_rejects_wrong_secret():
    response = client.delete(
        "/internal/documents/d1/vectors",
        headers={"X-Internal-Secret": "wrong"},
    )
    assert response.status_code == 401


def test_delete_vectors_endpoint_swallows_delete_failure(mocker):
    # The route's except-and-swallow branch (see api/documents.py) had no
    # direct coverage even though the behaviour is correct: an unreachable
    # Qdrant or a never-created collection must still look like a
    # successful idempotent delete to the caller.
    mocker.patch(
        "app.api.documents.delete_document_vectors",
        side_effect=RuntimeError("boom"),
    )
    response = client.delete(
        "/internal/documents/d1/vectors",
        headers={"X-Internal-Secret": settings.internal_service_secret},
    )
    assert response.status_code == 200
    assert response.json() == {"deleted": True}


def test_ingest_deletes_existing_vectors_before_upserting_new_ones(mocker):
    # Review Focus item 5: a reprocess must replace, not diff — this pins the
    # ordering so a shrinking chunk count can never leave orphaned points.
    call_order = []
    mocker.patch(
        "app.api.documents.delete_document_vectors",
        side_effect=lambda *a: call_order.append("delete"),
    )
    mocker.patch(
        "app.api.documents.upsert_chunks",
        side_effect=lambda *a: call_order.append("upsert"),
    )
    mocker.patch("app.api.documents.embed_texts", return_value=[[0.0] * 1536])
    response = client.post(
        "/internal/documents/ingest",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        files={"file": ("a.txt", b"hello", "text/plain")},
        data={
            "document_id": "d1",
            "owner_id": "u1",
            "workspace_id": "w1",
            "mime_type": "text/plain",
            "title": "A",
        },
    )
    assert response.status_code == 200
    assert call_order == ["delete", "upsert"]


def test_ingest_endpoint_returns_page_count_and_chunk_count():
    response = client.post(
        "/internal/documents/ingest",
        headers={"X-Internal-Secret": settings.internal_service_secret},
        files={"file": ("a.txt", b"hello world", "text/plain")},
        data={
            "document_id": "d2",
            "owner_id": "u1",
            "workspace_id": "w1",
            "mime_type": "text/plain",
            "title": "A",
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body == {"page_count": None, "chunk_count": 1}
