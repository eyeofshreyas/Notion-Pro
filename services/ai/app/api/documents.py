import httpx2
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

    try:
        vectors = embed_texts([chunk.content for chunk in chunks])

        # Replace-not-diff: clear any existing points for this document
        # immediately before writing the new ones, so the window where the
        # document has zero vectors is just the gap between these two
        # calls rather than the whole extract+chunk+embed duration above.
        # A reprocess whose chunk count shrinks still never leaves orphaned
        # Qdrant points behind.
        delete_document_vectors(document_id)
        upsert_chunks(document_id, owner_id, workspace_id, title, chunks, vectors)
    except httpx2.HTTPStatusError as exc:
        status_code = exc.response.status_code
        # A deterministic 4xx from OpenAI/Qdrant (bad API key, bad model,
        # malformed request, ...) will never succeed no matter how many
        # times the Node worker retries it - surface it as the same
        # terminal-failure signal ExtractionError already uses. 408/429 are
        # excluded because those ARE worth retrying. Anything else (5xx,
        # 408, 429, or a non-HTTPStatusError failure entirely) propagates
        # unhandled so the worker's retry policy still treats it as
        # transient.
        if 400 <= status_code < 500 and status_code not in (408, 429):
            raise HTTPException(
                status_code=422, detail="Failed to embed or store document vectors"
            ) from exc
        raise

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
