import uuid

import httpx2

from app.core.config import get_settings
from app.document_processing.chunking import Chunk

_TIMEOUT_SECONDS = 10.0

# Qdrant point IDs must be an unsigned 64-bit int or a UUID - a colon-joined
# string like "<document_id>:<chunk index>" is rejected outright (HTTP 400)
# by a real Qdrant server. uuid5 deterministically derives a UUID from that
# same string, so re-ingesting the same document/chunk still maps to the
# same point id (idempotent re-indexing) without changing what's readable:
# the original string lives on unchanged in payload.chunk_id. Namespace UUID
# is arbitrary/fixed - any constant works, this one is just a fresh random
# UUID so it doesn't collide with another service's uuid5 namespace.
_POINT_ID_NAMESPACE = uuid.UUID("c3b1a7a0-5e3c-4b1a-9c3e-5f6a7b8c9d0e")

# A few hundred points per PUT is a common safe default for Qdrant: it keeps
# each request's payload (point id + vector + payload fields) comfortably
# within the 10s client timeout above, instead of one unbounded PUT whose
# size scales with document length (a 20MB document can produce on the
# order of 20,000 chunks/points).
_BATCH_SIZE = 200


def _client() -> httpx2.Client:
    return httpx2.Client(base_url=get_settings().qdrant_url, timeout=_TIMEOUT_SECONDS)


def upsert_chunks(
    source_id: str,
    owner_id: str,
    workspace_id: str,
    title: str,
    chunks: list[Chunk],
    vectors: list[list[float]],
    source_type: str,
) -> None:
    settings = get_settings()
    points = []
    for i, chunk in enumerate(chunks):
        chunk_id = f"{source_id}:{chunk.index}"
        points.append(
            {
                "id": str(uuid.uuid5(_POINT_ID_NAMESPACE, chunk_id)),
                "vector": vectors[i],
                "payload": {
                    "owner_id": owner_id,
                    "workspace_id": workspace_id,
                    "source_type": source_type,
                    "source_id": source_id,
                    "chunk_id": chunk_id,
                    "title": title,
                    "page_number": chunk.page_number,
                    "chunk_index": chunk.index,
                    "content": chunk.content,
                },
            }
        )
    # `or [[]]` keeps the zero-points case making exactly one (empty) PUT,
    # matching prior behaviour instead of silently making zero calls.
    batches = [
        points[start : start + _BATCH_SIZE]
        for start in range(0, len(points), _BATCH_SIZE)
    ] or [[]]

    with _client() as client:
        collection_ready = False
        for batch in batches:
            response = client.put(
                f"/collections/{settings.qdrant_collection}/points",
                json={"points": batch},
            )
            if response.status_code == 404 and not collection_ready:
                # First-ever ingest against a fresh Qdrant - the collection
                # doesn't exist yet. Create it once, then retry this batch.
                # `collection_ready` ensures later batches never attempt
                # this create step again even if they also hit a 404.
                client.put(
                    f"/collections/{settings.qdrant_collection}",
                    json={
                        "vectors": {
                            "size": settings.embedding_dimensions,
                            "distance": "Cosine",
                        }
                    },
                ).raise_for_status()
                collection_ready = True
                response = client.put(
                    f"/collections/{settings.qdrant_collection}/points",
                    json={"points": batch},
                )
            else:
                collection_ready = True
            response.raise_for_status()


def delete_source_vectors(source_id: str) -> None:
    settings = get_settings()
    with _client() as client:
        response = client.post(
            f"/collections/{settings.qdrant_collection}/points/delete",
            json={
                "filter": {
                    "must": [{"key": "source_id", "match": {"value": source_id}}]
                }
            },
        )
        if response.status_code == 404:
            # Nothing to delete - the collection hasn't been created yet
            # (e.g. this is the very first ingest for any document). An
            # idempotent delete of zero points is still a successful delete.
            return
        response.raise_for_status()


# ponytail: 0.2 cosine similarity is a conservative floor to cut off
# obviously-irrelevant nearest neighbors (Qdrant's points/search otherwise
# returns its top-k unconditionally, even for a query with no real match in
# the workspace) - not a tuned value, revisit once real query/result pairs
# are available to calibrate against.
_MIN_RELEVANCE_SCORE = 0.2


def search_chunks(
    query_vector: list[float],
    owner_id: str,
    workspace_id: str,
    source_type: str | None,
    limit: int,
    source_ids: list[str] | None = None,
) -> list[dict]:
    settings = get_settings()
    # Build the filter with owner_id and workspace_id always present
    must_filters = [
        {"key": "owner_id", "match": {"value": owner_id}},
        {"key": "workspace_id", "match": {"value": workspace_id}},
    ]
    # Add source_type filter only when provided
    if source_type is not None:
        must_filters.append({"key": "source_type", "match": {"value": source_type}})
    # Add source_id filter whenever an explicit set was given (selected_sources
    # scope) - `is not None`, not truthiness: an explicitly empty list means
    # "scope to nothing" and must fail CLOSED (filter matches zero points),
    # not silently fall through to "no filter at all" the way a truthiness
    # check would.
    if source_ids is not None:
        must_filters.append({"key": "source_id", "match": {"any": source_ids}})

    with _client() as client:
        response = client.post(
            f"/collections/{settings.qdrant_collection}/points/search",
            json={
                "vector": query_vector,
                "filter": {"must": must_filters},
                "limit": limit,
                "with_payload": True,
                "score_threshold": _MIN_RELEVANCE_SCORE,
            },
        )
        if response.status_code == 404:
            # Collection hasn't been created yet - nothing to search
            return []
        response.raise_for_status()

    # Map results to the expected format
    result = response.json()
    hits = []
    for point in result.get("result", []):
        payload = point.get("payload", {})
        hits.append({
            "source_type": payload.get("source_type"),
            "source_id": payload.get("source_id"),
            "chunk_id": payload.get("chunk_id"),
            "title": payload.get("title"),
            "page_number": payload.get("page_number"),
            "content": payload.get("content"),
            "score": point.get("score"),
        })
    return hits


def get_chunks_by_source(
    source_id: str,
    owner_id: str,
    workspace_id: str,
) -> list[dict]:
    settings = get_settings()
    # Build the filter with all three identity fields
    must_filters = [
        {"key": "owner_id", "match": {"value": owner_id}},
        {"key": "workspace_id", "match": {"value": workspace_id}},
        {"key": "source_id", "match": {"value": source_id}},
        # Point IDs are uuid5 hashes - effectively random order relative to
        # chunk_index - so an unbounded scroll capped at `limit` would
        # return a pseudo-random scatter of chunks for a document with more
        # than 150 of them, not its first 150 in order. Bounding
        # chunk_index makes the 150-chunk cap actually capture the
        # document's opening section, which the sort below then orders.
        {"key": "chunk_index", "range": {"lt": 150}},
    ]

    with _client() as client:
        response = client.post(
            f"/collections/{settings.qdrant_collection}/points/scroll",
            json={
                "filter": {"must": must_filters},
                "limit": 150,
                "with_payload": True,
            },
        )
        if response.status_code == 404:
            # Collection hasn't been created yet - nothing to retrieve
            return []
        response.raise_for_status()

    # Map results to the expected format and sort by chunk_index
    # Scroll response nests points one level deeper than search
    result = response.json()
    hits = []
    for point in result.get("result", {}).get("points", []):
        payload = point.get("payload", {})
        hits.append({
            "source_type": payload.get("source_type"),
            "source_id": payload.get("source_id"),
            "chunk_id": payload.get("chunk_id"),
            "title": payload.get("title"),
            "page_number": payload.get("page_number"),
            "chunk_index": payload.get("chunk_index"),
            "content": payload.get("content"),
        })
    return sorted(hits, key=lambda h: h.get("chunk_index", 0))
