import uuid

import httpx2
import pytest

from app.core.config import get_settings
from app.document_processing.chunking import Chunk
from app.vector_store.qdrant_store import (
    _BATCH_SIZE,
    _POINT_ID_NAMESPACE,
    delete_document_vectors,
    upsert_chunks,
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
    def __init__(self, status_code):
        self.status_code = status_code

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx2.HTTPStatusError(
                "error", request=None, response=httpx2.Response(self.status_code)
            )


class _FakeClient:
    def __init__(self, put_responses=None, post_responses=None):
        self.put_responses = list(put_responses or [])
        self.post_responses = list(post_responses or [])
        self.calls = []

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def put(self, path, json):
        self.calls.append(("PUT", path, json))
        return self.put_responses.pop(0)

    def post(self, path, json):
        self.calls.append(("POST", path, json))
        return self.post_responses.pop(0)


def _patch_client(monkeypatch, client):
    monkeypatch.setattr(
        "app.vector_store.qdrant_store.httpx2.Client",
        lambda base_url, timeout: client,
    )


def test_upsert_chunks_puts_points_with_expected_payload_shape(monkeypatch):
    client = _FakeClient(put_responses=[_FakeResponse(200)])
    _patch_client(monkeypatch, client)
    chunks = [Chunk(index=0, page_number=1, content="hello")]

    upsert_chunks("doc1", "owner1", "ws1", "Title", chunks, [[0.1, 0.2]])

    method, path, body = client.calls[0]
    assert method == "PUT"
    assert path == "/collections/knowledge_chunks/points"
    point = body["points"][0]
    # Qdrant only accepts an unsigned int or UUID as a point id - a raw
    # "doc1:0" string gets a 400 from a real server. The id must be a UUID
    # deterministically derived from that string, so the same chunk always
    # maps to the same point (idempotent re-indexing), while the readable
    # string itself still lives on, unchanged, in payload.chunk_id below.
    assert point["id"] == str(uuid.uuid5(_POINT_ID_NAMESPACE, "doc1:0"))
    assert point["vector"] == [0.1, 0.2]
    assert point["payload"] == {
        "owner_id": "owner1",
        "workspace_id": "ws1",
        "source_type": "document",
        "source_id": "doc1",
        "chunk_id": "doc1:0",
        "title": "Title",
        "page_number": 1,
        "chunk_index": 0,
        "content": "hello",
    }


def test_upsert_chunks_point_id_is_deterministic_across_separate_calls(monkeypatch):
    # The whole point of uuid5 here is idempotent re-indexing: ingesting the
    # same document/chunk twice (e.g. a reprocess) must land on the same
    # Qdrant point id both times, not a fresh random one.
    chunks = [Chunk(index=0, page_number=1, content="hello")]

    client_a = _FakeClient(put_responses=[_FakeResponse(200)])
    _patch_client(monkeypatch, client_a)
    upsert_chunks("doc1", "owner1", "ws1", "Title", chunks, [[0.1, 0.2]])

    client_b = _FakeClient(put_responses=[_FakeResponse(200)])
    _patch_client(monkeypatch, client_b)
    upsert_chunks("doc1", "owner1", "ws1", "Title", chunks, [[0.1, 0.2]])

    id_a = client_a.calls[0][2]["points"][0]["id"]
    id_b = client_b.calls[0][2]["points"][0]["id"]
    assert uuid.UUID(id_a) == uuid.UUID(id_b)


def test_upsert_chunks_creates_collection_on_404_then_retries(monkeypatch):
    client = _FakeClient(
        put_responses=[_FakeResponse(404), _FakeResponse(200), _FakeResponse(200)]
    )
    _patch_client(monkeypatch, client)
    chunks = [Chunk(index=0, page_number=None, content="hello")]

    upsert_chunks("doc1", "owner1", "ws1", "Title", chunks, [[0.1]])

    methods_and_paths = [(m, p) for m, p, _ in client.calls]
    assert methods_and_paths == [
        ("PUT", "/collections/knowledge_chunks/points"),
        ("PUT", "/collections/knowledge_chunks"),
        ("PUT", "/collections/knowledge_chunks/points"),
    ]
    create_body = client.calls[1][2]
    assert create_body == {"vectors": {"size": 1536, "distance": "Cosine"}}


def test_upsert_chunks_raises_on_persistent_failure(monkeypatch):
    client = _FakeClient(put_responses=[_FakeResponse(500)])
    _patch_client(monkeypatch, client)

    with pytest.raises(httpx2.HTTPStatusError):
        upsert_chunks("doc1", "owner1", "ws1", "Title", [], [])


def test_upsert_chunks_batches_large_point_lists_into_multiple_puts(monkeypatch):
    point_count = _BATCH_SIZE + 5
    client = _FakeClient(put_responses=[_FakeResponse(200), _FakeResponse(200)])
    _patch_client(monkeypatch, client)
    chunks = [
        Chunk(index=i, page_number=None, content=str(i)) for i in range(point_count)
    ]
    vectors = [[0.0] for _ in range(point_count)]

    upsert_chunks("doc1", "owner1", "ws1", "Title", chunks, vectors)

    put_calls = [call for call in client.calls if call[0] == "PUT"]
    assert len(put_calls) == 2
    assert len(put_calls[0][2]["points"]) == _BATCH_SIZE
    assert len(put_calls[1][2]["points"]) == 5


def test_delete_document_vectors_posts_filter_on_source_id(monkeypatch):
    client = _FakeClient(post_responses=[_FakeResponse(200)])
    _patch_client(monkeypatch, client)

    delete_document_vectors("doc1")

    method, path, body = client.calls[0]
    assert method == "POST"
    assert path == "/collections/knowledge_chunks/points/delete"
    assert body == {
        "filter": {"must": [{"key": "source_id", "match": {"value": "doc1"}}]}
    }


def test_delete_document_vectors_treats_missing_collection_as_noop(monkeypatch):
    client = _FakeClient(post_responses=[_FakeResponse(404)])
    _patch_client(monkeypatch, client)

    delete_document_vectors("doc1")  # must not raise
