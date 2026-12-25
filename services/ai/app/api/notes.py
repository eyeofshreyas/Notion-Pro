import httpx2
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.internal_auth import require_internal_secret
from app.document_processing.chunking import chunk_text
from app.embeddings.openai_provider import embed_texts
from app.vector_store.qdrant_store import delete_source_vectors, upsert_chunks

router = APIRouter(
    prefix="/internal/notes",
    dependencies=[Depends(require_internal_secret)],
)


class NoteIngestRequest(BaseModel):
    note_id: str
    owner_id: str
    workspace_id: str
    title: str
    plain_text: str


@router.post("/ingest")
def ingest_note(body: NoteIngestRequest):
    # Plain `def`, not `async def`: this handler's own body and everything
    # it calls (httpx2's sync client inside embed_texts/upsert_chunks/
    # delete_source_vectors, plus the CPU-bound chunk_text) is blocking.
    # FastAPI runs a sync path-operation function in a worker thread pool
    # instead of on the event loop, so a large ingest no longer stalls
    # every other concurrent request (health checks included) for its full
    # duration.

    # If plain_text is blank, delete any existing vectors and return zero chunks
    if not body.plain_text.strip():
        delete_source_vectors(body.note_id)
        return {"chunk_count": 0}

    settings = get_settings()
    # Chunk the text using the existing chunker with page_number=None
    chunks = chunk_text(
        [(None, body.plain_text)], settings.chunk_size, settings.chunk_overlap
    )

    try:
        vectors = embed_texts([chunk.content for chunk in chunks])

        # Replace-not-diff: clear any existing points for this note
        # immediately before writing the new ones, so the window where the
        # note has zero vectors is just the gap between these two calls
        # rather than the whole embed duration above.
        delete_source_vectors(body.note_id)
        upsert_chunks(
            body.note_id,
            body.owner_id,
            body.workspace_id,
            body.title,
            chunks,
            vectors,
            "note",
        )
    except httpx2.HTTPStatusError as exc:
        status_code = exc.response.status_code
        # Only a status that means "this request's content is the problem"
        # is a genuinely terminal failure - retrying the same note would
        # hit the same error no matter how many times. Everything else
        # (401, 403, 404, 408, 429, 5xx) propagates unhandled so the
        # worker's retry policy still treats it as transient.
        if status_code in (400, 413, 422):
            raise HTTPException(
                status_code=422, detail="Failed to embed or store note vectors"
            ) from exc
        raise

    return {"chunk_count": len(chunks)}


@router.delete("/{note_id}/vectors")
def delete_vectors(note_id: str):
    # delete_source_vectors already treats "collection doesn't exist yet"
    # (Qdrant 404 - nothing to delete) as a no-op and returns normally, so
    # there's nothing left here to swallow as idempotent. Any exception that
    # still reaches this point is a genuine Qdrant failure - let it
    # propagate into a 5xx so the Node caller's error path (log + re-enqueue
    # via the note-ingest job) actually fires, instead of this endpoint
    # lying with "deleted": true while the note stays searchable.
    delete_source_vectors(note_id)
    return {"deleted": True}
