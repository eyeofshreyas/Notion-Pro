import { Document } from '../modules/documents/document.model.js';
import type { FileStorage } from '../modules/documents/document.storage.js';
import { logger } from '../lib/logger.js';

// A truncation ceiling for processingError — the AI service's `detail` is
// free text (and on a 422 it's at least bounded by FastAPI's own validation
// error shape), but nothing stops it from being huge, and this field is
// surfaced straight to the document's owner.
const MAX_PROCESSING_ERROR_LENGTH = 500;

export interface ProcessDocumentIngestDeps {
  storage: FileStorage;
  aiServiceUrl: string;
  internalServiceSecret: string;
  fetchImpl?: typeof fetch;
}

interface IngestSuccessBody {
  page_count: number | null;
  chunk_count: number;
}

interface IngestErrorBody {
  detail?: unknown;
}

// Best-effort cleanup for the race where the AI service's ingest call
// already upserted vectors into Qdrant before we noticed the Document row
// was deleted out from under us. There's no Document row left to write a
// status to, and nothing left to retry, so a failure here is logged and
// swallowed rather than thrown — same shape, same reasoning as the DELETE
// call document.routes.ts's deleteVectors already makes, except that one is
// allowed to throw (it has a caller that can react to it) and this one
// isn't. The AI service's DELETE-vectors endpoint always returns success by
// design, so this is idempotent even when there's nothing to clean up.
async function cleanupOrphanedVectors(
  documentId: string,
  deps: ProcessDocumentIngestDeps,
): Promise<void> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${deps.aiServiceUrl}/internal/documents/${documentId}/vectors`, {
      method: 'DELETE',
      headers: { 'X-Internal-Secret': deps.internalServiceSecret },
    });
    if (!res.ok) {
      logger.error(
        { documentId, status: res.status },
        '[documentIngest] orphaned-vector cleanup returned a non-ok status',
      );
    }
  } catch (err) {
    const safeError =
      err instanceof Error ? { name: err.name, message: err.message } : { value: String(err) };
    logger.error(safeError, '[documentIngest] orphaned-vector cleanup failed');
  }
}

export async function processDocumentIngestJob(
  documentId: string,
  deps: ProcessDocumentIngestDeps,
): Promise<void> {
  const doc = await Document.findById(documentId);
  // Deleted mid-flight (e.g. the owner deleted it between enqueue and the
  // worker picking it up) — nothing left to process or write back to.
  if (!doc) {
    await cleanupOrphanedVectors(documentId, deps);
    return;
  }

  doc.status = 'processing';
  await doc.save();

  const buffer = await deps.storage.get(doc.storageKey);
  const fetchImpl = deps.fetchImpl ?? fetch;

  const form = new FormData();
  form.set('document_id', documentId);
  form.set('owner_id', doc.ownerId);
  form.set('workspace_id', doc.workspaceId);
  form.set('mime_type', doc.mimeType);
  form.set('title', doc.title);
  form.set(
    'file',
    new Blob([Uint8Array.from(buffer)], { type: doc.mimeType }),
    doc.originalFileName,
  );

  const response = await fetchImpl(`${deps.aiServiceUrl}/internal/documents/ingest`, {
    method: 'POST',
    headers: { 'X-Internal-Secret': deps.internalServiceSecret },
    body: form,
    signal: AbortSignal.timeout(30_000),
  });

  // 422 is the AI service's own terminal judgment (unextractable content, or
  // a deterministic 4xx from its embed/upsert calls) — write it as a
  // permanent failure and return normally so BullMQ never retries a job the
  // AI service has already judged unrecoverable.
  if (response.status === 422) {
    const body = (await response.json().catch(() => ({}))) as IngestErrorBody;
    const detail = typeof body.detail === 'string' ? body.detail : 'document ingest failed';
    const stillExists = await Document.exists({ _id: documentId });
    if (!stillExists) {
      await cleanupOrphanedVectors(documentId, deps);
      return;
    }
    await Document.updateOne(
      { _id: documentId },
      {
        $set: {
          status: 'failed',
          processingError: detail.slice(0, MAX_PROCESSING_ERROR_LENGTH),
        },
      },
    );
    return;
  }

  // Anything else non-2xx (network error already throws before here; a 5xx,
  // 408, 429, or any other unexpected status) is transient from the worker's
  // point of view — throw so BullMQ's own attempts/backoff retries it, and
  // leave the document in 'processing' (still accurate) rather than failed.
  if (!response.ok) {
    throw new Error(`document ingest request failed with status ${response.status}`);
  }

  const result = (await response.json()) as IngestSuccessBody;
  const stillExists = await Document.exists({ _id: documentId });
  if (!stillExists) {
    await cleanupOrphanedVectors(documentId, deps);
    return;
  }
  await Document.updateOne(
    { _id: documentId },
    {
      $set: {
        status: 'completed',
        chunkCount: result.chunk_count,
        ...(result.page_count != null ? { pageCount: result.page_count } : {}),
      },
    },
  );
}
