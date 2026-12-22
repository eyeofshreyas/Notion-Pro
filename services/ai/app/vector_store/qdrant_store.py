import httpx2

from app.core.config import get_settings
from app.document_processing.chunking import Chunk

_TIMEOUT_SECONDS = 10.0


def _client() -> httpx2.Client:
    return httpx2.Client(base_url=get_settings().qdrant_url, timeout=_TIMEOUT_SECONDS)


def upsert_chunks(
    document_id: str,
    owner_id: str,
    workspace_id: str,
    title: str,
    chunks: list[Chunk],
    vectors: list[list[float]],
) -> None:
    settings = get_settings()
    points = [
        {
            "id": f"{document_id}:{chunk.index}",
            "vector": vectors[i],
            "payload": {
                "owner_id": owner_id,
                "workspace_id": workspace_id,
                "source_type": "document",
                "source_id": document_id,
                "chunk_id": f"{document_id}:{chunk.index}",
                "title": title,
                "page_number": chunk.page_number,
                "chunk_index": chunk.index,
                "content": chunk.content,
            },
        }
        for i, chunk in enumerate(chunks)
    ]

    with _client() as client:
        response = client.put(
            f"/collections/{settings.qdrant_collection}/points",
            json={"points": points},
        )
        if response.status_code == 404:
            # First-ever ingest against a fresh Qdrant - the collection
            # doesn't exist yet. Create it, then retry the upsert once.
            client.put(
                f"/collections/{settings.qdrant_collection}",
                json={
                    "vectors": {
                        "size": settings.embedding_dimensions,
                        "distance": "Cosine",
                    }
                },
            ).raise_for_status()
            response = client.put(
                f"/collections/{settings.qdrant_collection}/points",
                json={"points": points},
            )
        response.raise_for_status()


def delete_document_vectors(document_id: str) -> None:
    settings = get_settings()
    with _client() as client:
        response = client.post(
            f"/collections/{settings.qdrant_collection}/points/delete",
            json={
                "filter": {
                    "must": [{"key": "source_id", "match": {"value": document_id}}]
                }
            },
        )
        if response.status_code == 404:
            # Nothing to delete - the collection hasn't been created yet
            # (e.g. this is the very first ingest for any document). An
            # idempotent delete of zero points is still a successful delete.
            return
        response.raise_for_status()
