from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from app.core.config import get_settings
from app.core.internal_auth import require_internal_secret
from app.document_processing.chunking import chunk_text
from app.document_processing.extraction import ExtractionError, extract_text
from app.embeddings.openai_provider import embed_texts
from app.vector_store.qdrant_store import delete_document_vectors, upsert_chunks

router = APIRouter(
    prefix="/internal/documents",
    dependencies=[Depends(require_internal_secret)],
)


@router.post("/ingest")
def ingest_document(
    file: UploadFile = File(...),
    document_id: str = Form(...),
    owner_id: str = Form(...),
    workspace_id: str = Form(...),
    mime_type: str = Form(...),
    title: str = Form(...),
):
    # Plain `def`, not `async def`: this handler's own body and everything
    # it calls (httpx2's sync client inside embed_texts/upsert_chunks/
    # delete_document_vectors, plus the CPU-bound extract_text/chunk_text)
    # is blocking. FastAPI runs a sync path-operation function in a worker
    # thread pool instead of on the event loop, so a large ingest no longer
    # stalls every other concurrent request (health checks included) for
    # its full duration.
    #
    # Replace-not-diff: always clear any existing points for this document
    # before writing new ones, so a reprocess whose chunk count shrinks
    # never leaves orphaned Qdrant points behind. A failure here is a
    # transient AI-service failure, not a content judgment, so it's allowed
    # to propagate as a 500 for the worker's own retry policy to handle.
    delete_document_vectors(document_id)

    # `file.file` is the underlying SpooledTemporaryFile; `UploadFile.read`
    # is async-only and would block the event loop if awaited from a
    # thread-pool-run sync function, so read from the sync file object
    # directly.
    file_bytes = file.file.read()
    try:
        extracted = extract_text(file_bytes, mime_type)
    except ExtractionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    settings = get_settings()
    chunks = chunk_text(extracted.units, settings.chunk_size, settings.chunk_overlap)
    vectors = embed_texts([chunk.content for chunk in chunks])
    upsert_chunks(document_id, owner_id, workspace_id, title, chunks, vectors)

    return {"page_count": extracted.page_count, "chunk_count": len(chunks)}


@router.delete("/{document_id}/vectors")
def delete_vectors(document_id: str):
    try:
        delete_document_vectors(document_id)
    except Exception:  # noqa: BLE001 - this cleanup endpoint is idempotent
        # by contract (same "never raise, degrade instead" precedent as
        # api/health.py): a document row can be deleted on the Node side
        # regardless of whether Qdrant itself is reachable right now, and
        # the caller already treats this call as best-effort cleanup.
        pass
    return {"deleted": True}
