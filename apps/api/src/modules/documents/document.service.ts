import { Types } from 'mongoose';
import { Document, type IDocument } from './document.model.js';
import { validateUpload } from './document.upload-validation.js';
import type { FileStorage } from './document.storage.js';
import { getWorkspace } from '../workspaces/workspace.service.js';
import { enqueueDocumentIngest } from '../../jobs/documentQueue.js';
import { logger } from '../../lib/logger.js';

export interface CleanupDocumentArtifactsDeps {
  storage: FileStorage;
  deleteVectors: (documentId: string) => Promise<void>;
}

export interface DocumentDTO {
  id: string;
  ownerId: string;
  workspaceId: string;
  title: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  status: IDocument['status'];
  pageCount?: number;
  chunkCount: number;
  processingError?: string;
  createdAt: Date;
  updatedAt: Date;
}

export class DocumentNotFoundError extends Error {
  constructor() {
    super('Document not found');
    this.name = 'DocumentNotFoundError';
  }
}

function toDTO(doc: IDocument & { _id: Types.ObjectId }): DocumentDTO {
  return {
    id: doc._id.toString(),
    ownerId: doc.ownerId,
    workspaceId: doc.workspaceId,
    title: doc.title,
    originalFileName: doc.originalFileName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    status: doc.status,
    pageCount: doc.pageCount,
    chunkCount: doc.chunkCount,
    processingError: doc.processingError,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

// A documentId that isn't even a syntactically valid ObjectId can never
// match a document — short-circuit to the not-found error instead of
// letting Mongoose throw a CastError, mirroring workspace.service.ts /
// note.service.ts.
function assertValidId(documentId: string): void {
  if (!Types.ObjectId.isValid(documentId)) {
    throw new DocumentNotFoundError();
  }
}

export async function createDocument(
  ownerId: string,
  input: {
    workspaceId: string;
    title?: string;
    originalFileName: string;
    mimeType: string;
    buffer: Buffer;
  },
  deps: { storage: FileStorage; maxUploadSizeBytes: number },
): Promise<DocumentDTO> {
  const workspace = await getWorkspace(ownerId, input.workspaceId);

  // Propagated as-is (FileTooLargeError / UnsupportedFileTypeError) — the
  // route layer maps these to the appropriate HTTP status.
  validateUpload(
    { mimetype: input.mimeType, size: input.buffer.length, buffer: input.buffer },
    deps.maxUploadSizeBytes,
  );

  const storageKey = await deps.storage.put(input.buffer);

  const doc = await Document.create({
    ownerId,
    workspaceId: workspace.id,
    title: input.title ? input.title : input.originalFileName,
    originalFileName: input.originalFileName,
    mimeType: input.mimeType,
    sizeBytes: input.buffer.length,
    storageKey,
    status: 'queued',
    chunkCount: 0,
  });

  // If Redis/BullMQ is unavailable, don't leave the row stuck at 'queued'
  // with no job ever enqueued — mark it failed so it's visible and
  // reprocessable instead of letting the enqueue error bubble out of an
  // otherwise-successful upload.
  try {
    await enqueueDocumentIngest(doc._id.toString());
  } catch {
    doc.status = 'failed';
    doc.processingError = 'Failed to queue document for processing';
    await doc.save();
  }

  return toDTO(doc);
}

export async function listDocuments(
  ownerId: string,
  filters: { workspaceId: string; status?: IDocument['status']; limit: number; cursor?: string },
): Promise<{ items: DocumentDTO[]; nextCursor: string | null }> {
  const workspace = await getWorkspace(ownerId, filters.workspaceId);

  const filter: Record<string, unknown> = {
    ownerId,
    workspaceId: workspace.id,
    ...(filters.status && { status: filters.status }),
  };
  if (filters.cursor) {
    if (!Types.ObjectId.isValid(filters.cursor)) {
      return { items: [], nextCursor: null };
    }
    filter._id = { $lt: new Types.ObjectId(filters.cursor) };
  }

  // Fetch one extra row to know whether another page exists, without a
  // separate count query.
  const docs = await Document.find(filter)
    .sort({ _id: -1 })
    .limit(filters.limit + 1);

  const hasMore = docs.length > filters.limit;
  const items = docs.slice(0, filters.limit).map(toDTO);
  const nextCursor = hasMore ? items[items.length - 1].id : null;

  return { items, nextCursor };
}

export async function getDocument(ownerId: string, documentId: string): Promise<DocumentDTO> {
  assertValidId(documentId);
  const doc = await Document.findOne({ _id: documentId, ownerId });
  if (!doc) throw new DocumentNotFoundError();
  return toDTO(doc);
}

export async function getDocumentFile(
  ownerId: string,
  documentId: string,
  deps: { storage: FileStorage },
): Promise<{ buffer: Buffer; mimeType: string; originalFileName: string }> {
  assertValidId(documentId);
  const doc = await Document.findOne({ _id: documentId, ownerId });
  if (!doc) throw new DocumentNotFoundError();

  const buffer = await deps.storage.get(doc.storageKey);
  return { buffer, mimeType: doc.mimeType, originalFileName: doc.originalFileName };
}

export async function cleanupDocumentArtifacts(
  doc: { _id: Types.ObjectId; storageKey: string },
  deps: CleanupDocumentArtifactsDeps,
): Promise<void> {
  try {
    await deps.storage.delete(doc.storageKey);
  } catch (error) {
    const safeError =
      error instanceof Error ? { message: error.message } : { value: String(error) };
    logger.error(
      { documentId: doc._id.toString(), ...safeError },
      '[document cleanup] failed to delete stored file',
    );
  }

  try {
    await deps.deleteVectors(doc._id.toString());
  } catch (error) {
    const safeError =
      error instanceof Error ? { message: error.message } : { value: String(error) };
    logger.error(
      { documentId: doc._id.toString(), ...safeError },
      '[document cleanup] failed to delete vectors',
    );
  }
}

export async function deleteDocument(
  ownerId: string,
  documentId: string,
  deps: CleanupDocumentArtifactsDeps,
): Promise<void> {
  assertValidId(documentId);

  // Delete the Mongo row first so a race with an in-flight ingest job can no
  // longer find it to write results onto. Storage/vector cleanup below is
  // synchronous best-effort, not retried (no ProcessingJob resource this
  // phase) — a failure here just leaves an orphaned blob/vectors, logged
  // rather than thrown.
  const doc = await Document.findOneAndDelete({ _id: documentId, ownerId });
  if (!doc) throw new DocumentNotFoundError();

  await cleanupDocumentArtifacts(doc, deps);
}

export async function reprocessDocument(ownerId: string, documentId: string): Promise<DocumentDTO> {
  assertValidId(documentId);
  const doc = await Document.findOneAndUpdate(
    { _id: documentId, ownerId },
    { $set: { status: 'queued', processingError: null } },
    { returnDocument: 'after' },
  );
  if (!doc) throw new DocumentNotFoundError();

  // Same enqueue-failure handling as createDocument: don't strand the row
  // at 'queued' with no job behind it.
  try {
    await enqueueDocumentIngest(doc._id.toString());
  } catch {
    doc.status = 'failed';
    doc.processingError = 'Failed to queue document for processing';
    await doc.save();
  }

  return toDTO(doc);
}
