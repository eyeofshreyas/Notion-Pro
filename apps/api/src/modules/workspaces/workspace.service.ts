import { Types } from 'mongoose';
import { Workspace, type IWorkspace } from './workspace.model.js';
import { Note } from '../notes/note.model.js';
import { Document } from '../documents/document.model.js';
import { cleanupDocumentArtifacts } from '../documents/document.service.js';
import type { FileStorage } from '../documents/document.storage.js';
import { deleteDocumentVectors, deleteSourceVectors } from '../../jobs/vectorCleanup.js';
import { Conversation } from '../conversations/conversation.model.js';
import { Message } from '../conversations/message.model.js';
import { Summary } from '../ai-tools/summary.model.js';
import { FlashcardSet } from '../ai-tools/flashcardSet.model.js';
import { Quiz } from '../ai-tools/quiz.model.js';
import { ConceptList } from '../ai-tools/conceptList.model.js';
import { logger } from '../../lib/logger.js';

export interface WorkspaceDTO {
  id: string;
  ownerId: string;
  name: string;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
}

export class WorkspaceNotFoundError extends Error {
  constructor() {
    super('Workspace not found');
    this.name = 'WorkspaceNotFoundError';
  }
}

export class WorkspaceNotEmptyError extends Error {
  constructor() {
    super('Workspace still has notes in it');
    this.name = 'WorkspaceNotEmptyError';
  }
}

function toDTO(doc: IWorkspace & { _id: Types.ObjectId }): WorkspaceDTO {
  return {
    id: doc._id.toString(),
    ownerId: doc.ownerId,
    name: doc.name,
    description: doc.description,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

// A workspaceId that isn't even a syntactically valid ObjectId can never
// match a document — short-circuit to the same not-found error instead of
// letting Mongoose throw a CastError (which would otherwise surface as a 500
// and, worse, behave differently from the "wrong owner" case).
function assertValidId(workspaceId: string): void {
  if (!Types.ObjectId.isValid(workspaceId)) {
    throw new WorkspaceNotFoundError();
  }
}

export async function createWorkspace(
  ownerId: string,
  input: { name: string; description?: string },
): Promise<WorkspaceDTO> {
  const doc = await Workspace.create({
    ownerId,
    name: input.name,
    description: input.description,
  });
  return toDTO(doc);
}

export async function listWorkspaces(
  ownerId: string,
  pagination: { limit: number; cursor?: string },
): Promise<{ items: WorkspaceDTO[]; nextCursor: string | null }> {
  // Always scoped to ownerId — no exceptions.
  const filter: Record<string, unknown> = { ownerId };

  if (pagination.cursor) {
    if (!Types.ObjectId.isValid(pagination.cursor)) {
      return { items: [], nextCursor: null };
    }
    filter._id = { $lt: new Types.ObjectId(pagination.cursor) };
  }

  // Fetch one extra row to know whether another page exists, without a
  // separate count query.
  const docs = await Workspace.find(filter)
    .sort({ _id: -1 })
    .limit(pagination.limit + 1);

  const hasMore = docs.length > pagination.limit;
  const items = docs.slice(0, pagination.limit).map(toDTO);
  const nextCursor = hasMore ? items[items.length - 1].id : null;

  return { items, nextCursor };
}

export async function getWorkspace(ownerId: string, workspaceId: string): Promise<WorkspaceDTO> {
  assertValidId(workspaceId);
  const doc = await Workspace.findOne({ _id: workspaceId, ownerId });
  if (!doc) throw new WorkspaceNotFoundError();
  return toDTO(doc);
}

export async function updateWorkspace(
  ownerId: string,
  workspaceId: string,
  input: { name?: string; description?: string },
): Promise<WorkspaceDTO> {
  assertValidId(workspaceId);

  const update: Record<string, unknown> = {};
  if (input.name !== undefined) update.name = input.name;
  if (input.description !== undefined) update.description = input.description;

  const doc = await Workspace.findOneAndUpdate(
    { _id: workspaceId, ownerId },
    { $set: update },
    { returnDocument: 'after' },
  );
  if (!doc) throw new WorkspaceNotFoundError();
  return toDTO(doc);
}

// Best-effort cascade for everything a workspace owns besides its notes
// (notes keep the existing non-empty guard above — this never runs while
// any remain). Document file/vector cleanup is per-document best-effort via
// cleanupDocumentArtifacts (already swallows its own errors), so a failure
// there never blocks the Mongo-row deletes below, and re-running after a
// partial failure is safe: every step here is idempotent against rows that
// are already gone.
export async function cleanupWorkspaceResources(
  ownerId: string,
  workspaceId: string,
  deps: { storage: FileStorage },
): Promise<void> {
  const docs = await Document.find({ ownerId, workspaceId });

  // Delete the rows before touching storage/vectors, mirroring
  // document.service.ts's deleteDocument (and its comment) — otherwise a
  // document still mid-ingest can have its row survive this loop's own
  // vector delete, have the in-flight ingest job find that same row still
  // present and write a normal "completed" status with freshly-upserted
  // vectors, and then never get cleaned up again once the row disappears.
  await Document.deleteMany({ ownerId, workspaceId });

  for (const doc of docs) {
    await cleanupDocumentArtifacts(doc, {
      storage: deps.storage,
      deleteVectors: deleteDocumentVectors,
    });
  }

  const conversations = await Conversation.find({ ownerId, workspaceId }).select('_id');
  const conversationIds = conversations.map((c) => c._id.toString());
  await Message.deleteMany({ conversationId: { $in: conversationIds } });

  // A plain array of calls rather than mapping over [Conversation, Summary,
  // FlashcardSet, Quiz, ConceptList] — those Models' deleteMany filter types
  // don't unify cleanly, and five explicit calls read just as clearly.
  await Promise.all([
    Conversation.deleteMany({ ownerId, workspaceId }),
    Summary.deleteMany({ ownerId, workspaceId }),
    FlashcardSet.deleteMany({ ownerId, workspaceId }),
    Quiz.deleteMany({ ownerId, workspaceId }),
    ConceptList.deleteMany({ ownerId, workspaceId }),
  ]);
}

export async function deleteWorkspace(
  ownerId: string,
  workspaceId: string,
  deps: { storage: FileStorage },
): Promise<void> {
  assertValidId(workspaceId);

  // Resolve the canonical workspace row first, via Mongoose's
  // case-insensitive ObjectId cast on `_id`, and use its own `_id.toString()`
  // for every subsequent query below. Note/Document/Conversation/etc. all
  // store workspaceId as a plain String field (case-sensitive, always in
  // canonical lowercase hex) — querying those with a differently-cased but
  // still-valid-ObjectId `workspaceId` would silently match nothing, both
  // bypassing the not-empty guard and leaving the cascade a no-op while the
  // workspace row itself still gets deleted via the `_id` cast.
  const ws = await Workspace.findOne({ _id: workspaceId, ownerId });
  if (!ws) throw new WorkspaceNotFoundError();
  const id = ws._id.toString();

  const noteCount = await Note.countDocuments({ ownerId, workspaceId: id });
  if (noteCount > 0) {
    throw new WorkspaceNotEmptyError();
  }

  await cleanupWorkspaceResources(ownerId, id, deps);

  await Workspace.findOneAndDelete({ _id: ws._id, ownerId });
}

// Same cascade as deleteWorkspace, minus the not-empty guard — this also
// deletes the workspace's notes. Only for account-level deletion, where the
// caller has already decided to wipe the workspace regardless of contents;
// never routed to from a direct "delete this workspace" request.
export async function forceDeleteWorkspace(
  ownerId: string,
  workspaceId: string,
  deps: { storage: FileStorage },
): Promise<void> {
  assertValidId(workspaceId);

  const ws = await Workspace.findOne({ _id: workspaceId, ownerId });
  if (!ws) throw new WorkspaceNotFoundError();
  const id = ws._id.toString();

  const notes = await Note.find({ ownerId, workspaceId: id }).select('_id');
  for (const note of notes) {
    await deleteSourceVectors(note._id.toString()).catch((error) => {
      const safeError =
        error instanceof Error ? { message: error.message } : { value: String(error) };
      logger.error(
        { noteId: note._id.toString(), ...safeError },
        '[workspace cleanup] failed to delete note vectors',
      );
    });
  }
  await Note.deleteMany({ ownerId, workspaceId: id });

  await cleanupWorkspaceResources(ownerId, id, deps);

  const deleted = await Workspace.findOneAndDelete({ _id: ws._id, ownerId });
  if (!deleted) throw new WorkspaceNotFoundError();
}
