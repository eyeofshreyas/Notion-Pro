"""Integration test against a REAL Qdrant instance - no mocks.

Every other test in this package mocks httpx2.Client, which is exactly how
C1 (the colon-joined point id Qdrant rejects with a real 400) went
undetected: the mock happily accepted whatever shape of "id" the code sent.
This test talks to an actual qdrant/qdrant:v1.12.4 container (the version
pinned in this repo's docker-compose.yml) over the wire.

Skipped automatically if nothing is listening at QDRANT_URL - run
`docker compose up -d qdrant` first to exercise it for real.
"""

import os
import urllib.error
import urllib.request
import uuid

import pytest

from app.core.config import get_settings
from app.document_processing.chunking import Chunk

_QDRANT_URL = os.environ.get("QDRANT_URL", "http://localhost:6333")


def _qdrant_is_reachable() -> bool:
    try:
        urllib.request.urlopen(f"{_QDRANT_URL}/collections", timeout=1)
        return True
    except (urllib.error.URLError, OSError):
        return False


pytestmark = pytest.mark.skipif(
    not _qdrant_is_reachable(),
    reason=f"no real Qdrant reachable at {_QDRANT_URL} - "
    "run `docker compose up -d qdrant`",
)

_TEST_COLLECTION = "knowledge_chunks_real_test"


@pytest.fixture(autouse=True)
def _settings_against_real_qdrant(monkeypatch):
    monkeypatch.setenv("QDRANT_URL", _QDRANT_URL)
    monkeypatch.setenv("QDRANT_COLLECTION", _TEST_COLLECTION)
    monkeypatch.setenv("INTERNAL_SERVICE_SECRET", "secret")
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("OPENAI_CHAT_MODEL", "gpt-x")
    monkeypatch.setenv("OPENAI_EMBEDDING_MODEL", "embed-x")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()
    # Clean up the test collection so repeated runs don't accumulate state.
    import httpx2

    with httpx2.Client(base_url=_QDRANT_URL, timeout=10.0) as client:
        client.delete(f"/collections/{_TEST_COLLECTION}")


def test_upsert_chunks_against_a_real_qdrant_round_trips():
    # Deferred import so `upsert_chunks` picks up the monkeypatched settings
    # above rather than any cached module-level state.
    from app.vector_store.qdrant_store import upsert_chunks

    document_id = "real-doc-1"
    chunks = [Chunk(index=0, page_number=1, content="hello from a real qdrant")]
    vectors = [[0.1] * 1536]

    # The actual regression check: the old "<document_id>:<index>" point id
    # raised httpx2.HTTPStatusError (400) against a real server. This must
    # not raise.
    upsert_chunks(document_id, "owner1", "ws1", "Title", chunks, vectors, "document")

    expected_point_id = str(
        uuid.uuid5(
            uuid.UUID("c3b1a7a0-5e3c-4b1a-9c3e-5f6a7b8c9d0e"), f"{document_id}:0"
        )
    )

    import httpx2

    with httpx2.Client(base_url=_QDRANT_URL, timeout=10.0) as client:
        response = client.post(
            f"/collections/{_TEST_COLLECTION}/points",
            json={"ids": [expected_point_id], "with_payload": True},
        )
        response.raise_for_status()
        points = response.json()["result"]

    assert len(points) == 1
    assert points[0]["id"] == expected_point_id
    assert points[0]["payload"]["chunk_id"] == f"{document_id}:0"
    assert points[0]["payload"]["content"] == "hello from a real qdrant"
