import { Types } from 'mongoose';
import { Note, type INote } from './note.model.js';
import { extractPlainText } from './note.plaintext.js';
import { getWorkspace } from '../workspaces/workspace.service.js';
import { enqueueNoteIngest } from '../../jobs/noteQueue.js';
import { deleteSourceVectors } from '../../jobs/vectorCleanup.js';
import { logger } from '../../lib/logger.js';

export interface NoteDTO {
  id: string;
  ownerId: string;
  workspaceId: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  content: Record<string, unknown>;
  plainText: string;
  tags: string[];
  isFavorite: boolean;
  status: 'active' | 'archived' | 'trashed';
  contentVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export class NoteNotFoundError extends Error {
  constructor() {
    super('Note not found');
    this.name = 'NoteNotFoundError';
  }
}

export class InvalidParentError extends Error {
  constructor() {
    super('Invalid parent note');
    this.name = 'InvalidParentError';
  }
}

export class NoteConflictError extends Error {
  constructor() {
    super('Note has been modified since it was last loaded');
    this.name = 'NoteConflictError';
  }
}

// How many ancestor hops the cycle-detection walk will follow before giving
// up. Reaching this bound without finding a match is as safe as not finding
// a cycle: parentId is validated on every write, so a chain this long can
// only exist from a pre-existing data bug, not a real nested-page tree.
const MAX_ANCESTOR_WALK = 1000;

function toDTO(doc: INote & { _id: Types.ObjectId }): NoteDTO {
  return {
    id: doc._id.toString(),
    ownerId: doc.ownerId,
    workspaceId: doc.workspaceId,
    parentId: doc.parentId,
    title: doc.title,
    icon: doc.icon,
    content: doc.content,
    plainText: doc.plainText,
    tags: doc.tags,
    isFavorite: doc.isFavorite,
    status: doc.status,
    contentVersion: doc.contentVersion,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

// Log-and-continue: there's no field on Note to record an indexing failure
// (unlike Document's processingError), so a Redis/AI-service hiccup here
// must never fail the caller's save/trash/restore.
function logIndexError(noteId: string, err: unknown): void {
  const safeError = err instanceof Error ? { message: err.message } : { value: String(err) };
  logger.error({ noteId, ...safeError }, '[note index]');
}

// Keeps the AI service's index in sync with a note's content. Non-blank
// content is (re-)enqueued for ingestion; blank content gets its vectors
// deleted instead of silently skipped, same as trashing — a note cleared to
// blank must stop being searchable.
function indexAfterSave(noteId: string, plainText: string): Promise<void> {
  if (plainText.trim().length > 0) {
    return enqueueNoteIngest(noteId).catch((err) => logIndexError(noteId, err));
  }
  return deleteSourceVectors(noteId).catch((err) => logIndexError(noteId, err));
}

// A noteId that isn't even a syntactically valid ObjectId can never match a
// document — short-circuit to the not-found error instead of letting
// Mongoose throw a CastError, mirroring workspace.service.ts.
function assertValidId(noteId: string): void {
  if (!Types.ObjectId.isValid(noteId)) {
    throw new NoteNotFoundError();
  }
}

// Validates a proposed parentId: it must exist, be owned by `ownerId`, and
// live in the same workspace as the note being created/moved. When
// `excludeNoteId` is given (an existing note is being moved, not created),
// also walks the parent's ancestor chain to reject a move that would make
// the note its own descendant's descendant (a cycle).
async function validateParent(
  ownerId: string,
  workspaceId: string,
  parentId: string,
  excludeNoteId: string | null,
): Promise<void> {
  if (!Types.ObjectId.isValid(parentId)) {
    throw new InvalidParentError();
  }
  if (excludeNoteId !== null && parentId === excludeNoteId) {
    throw new InvalidParentError();
  }

  const parentDoc = await Note.findOne({ _id: parentId, ownerId });
  if (!parentDoc || parentDoc.workspaceId !== workspaceId) {
    throw new InvalidParentError();
  }

  if (excludeNoteId === null) {
    // Brand-new note: it can't already appear in any existing ancestor chain.
    return;
  }

  let currentId: string | null = parentDoc.parentId;
  for (let hops = 0; hops < MAX_ANCESTOR_WALK && currentId !== null; hops++) {
    if (currentId === excludeNoteId) {
      throw new InvalidParentError();
    }
    const current: INote | null = await Note.findOne({ _id: currentId, ownerId });
    if (!current) break;
    currentId = current.parentId;
  }
}

export async function createNote(
  ownerId: string,
  input: {
    workspaceId: string;
    title?: string;
    parentId?: string | null;
    content?: Record<string, unknown>;
  },
): Promise<NoteDTO> {
  const workspace = await getWorkspace(ownerId, input.workspaceId);

  if (input.parentId !== undefined && input.parentId !== null) {
    await validateParent(ownerId, workspace.id, input.parentId, null);
  }

  const title = input.title ? input.title : 'Untitled';
  const content = input.content ?? { type: 'doc', content: [] };

  const doc = await Note.create({
    ownerId,
    workspaceId: workspace.id,
    parentId: input.parentId ?? null,
    title,
    content,
    plainText: extractPlainText(content),
    contentVersion: 1,
  });

  // A brand-new note has no prior vectors to delete — unlike indexAfterSave
  // (used by updateNote/restoreNote, where a clear-to-blank must deindex
  // genuinely existing vectors), blank content here means no call at all.
  if (doc.plainText.trim().length > 0) {
    await enqueueNoteIngest(doc._id.toString()).catch((err) =>
      logIndexError(doc._id.toString(), err),
    );
  }

  return toDTO(doc);
}

export async function listNotes(
  ownerId: string,
  filters: {
    workspaceId: string;
    status?: 'active' | 'archived' | 'trashed';
    isFavorite?: boolean;
    limit: number;
    cursor?: string;
  },
): Promise<{ items: NoteDTO[]; nextCursor: string | null }> {
  const workspace = await getWorkspace(ownerId, filters.workspaceId);

  const filter: Record<string, unknown> = {
    ownerId,
    workspaceId: workspace.id,
    status: filters.status ?? 'active',
  };
  if (filters.isFavorite !== undefined) {
    filter.isFavorite = filters.isFavorite;
  }
  if (filters.cursor) {
    if (!Types.ObjectId.isValid(filters.cursor)) {
      return { items: [], nextCursor: null };
    }
    filter._id = { $lt: new Types.ObjectId(filters.cursor) };
  }

  // Fetch one extra row to know whether another page exists, without a
  // separate count query.
  const docs = await Note.find(filter)
    .sort({ _id: -1 })
    .limit(filters.limit + 1);

  const hasMore = docs.length > filters.limit;
  const items = docs.slice(0, filters.limit).map(toDTO);
  const nextCursor = hasMore ? items[items.length - 1].id : null;

  return { items, nextCursor };
}

export async function getNote(ownerId: string, noteId: string): Promise<NoteDTO> {
  assertValidId(noteId);
  const doc = await Note.findOne({ _id: noteId, ownerId });
  if (!doc) throw new NoteNotFoundError();
  return toDTO(doc);
}

export async function updateNote(
  ownerId: string,
  noteId: string,
  input: {
    title?: string;
    icon?: string | null;
    content?: Record<string, unknown>;
    contentVersion?: number;
    parentId?: string | null;
    tags?: string[];
  },
): Promise<NoteDTO> {
  assertValidId(noteId);

  const existing = await Note.findOne({ _id: noteId, ownerId });
  if (!existing) throw new NoteNotFoundError();

  if (input.parentId !== undefined && input.parentId !== null) {
    await validateParent(ownerId, existing.workspaceId, input.parentId, noteId);
  }

  const set: Record<string, unknown> = {};
  if (input.title !== undefined) set.title = input.title;
  if (input.icon !== undefined) set.icon = input.icon;
  if (input.tags !== undefined) set.tags = input.tags;
  if (input.parentId !== undefined) set.parentId = input.parentId;

  if (input.content !== undefined) {
    set.content = input.content;
    set.plainText = extractPlainText(input.content);

    // Atomic version-checked write (ADR 0009): the contentVersion the
    // caller last saw must still match the stored one, or someone else's
    // edit already landed.
    const updated = await Note.findOneAndUpdate(
      {
        _id: noteId,
        ownerId,
        workspaceId: existing.workspaceId,
        contentVersion: input.contentVersion,
      },
      { $set: set, $inc: { contentVersion: 1 } },
      { returnDocument: 'after' },
    );
    if (updated) {
      await indexAfterSave(updated._id.toString(), updated.plainText);
      return toDTO(updated);
    }

    // A null result is ambiguous between "not found/not yours" and "stale
    // version" — re-fetch by {_id, ownerId} alone to tell them apart.
    const stillExists = await Note.findOne({ _id: noteId, ownerId });
    if (!stillExists) throw new NoteNotFoundError();
    throw new NoteConflictError();
  }

  if (Object.keys(set).length === 0) {
    return toDTO(existing);
  }

  const updated = await Note.findOneAndUpdate(
    { _id: noteId, ownerId },
    { $set: set },
    { returnDocument: 'after' },
  );
  if (!updated) throw new NoteNotFoundError();

  // A title change alone (no content change) still lands in Qdrant's title
  // payload — skip indexing only when title didn't actually change
  // (tags/parentId-only updates don't touch the indexed payload).
  if (set.title !== undefined) {
    await indexAfterSave(updated._id.toString(), updated.plainText);
  }

  return toDTO(updated);
}

async function setStatus(
  ownerId: string,
  noteId: string,
  status: INote['status'],
): Promise<NoteDTO> {
  assertValidId(noteId);
  const doc = await Note.findOneAndUpdate(
    { _id: noteId, ownerId },
    { $set: { status } },
    { returnDocument: 'after' },
  );
  if (!doc) throw new NoteNotFoundError();
  return toDTO(doc);
}

export async function trashNote(ownerId: string, noteId: string): Promise<NoteDTO> {
  const note = await setStatus(ownerId, noteId, 'trashed');
  // Trashing deletes vectors unconditionally, regardless of content — not
  // via indexAfterSave, which would skip blank notes instead of deindexing
  // them. A failed direct delete must not leave the trashed note's vectors
  // live (and searchable) forever: fall back to re-enqueueing the
  // note-ingest job, which already deletes a trashed note's vectors with
  // BullMQ's own retry/backoff — routing the retry through a path that
  // already exists instead of losing the failure entirely.
  await deleteSourceVectors(note.id).catch((err) => {
    logIndexError(note.id, err);
    return enqueueNoteIngest(note.id).catch((enqueueErr) => logIndexError(note.id, enqueueErr));
  });
  return note;
}

export async function restoreNote(ownerId: string, noteId: string): Promise<NoteDTO> {
  const note = await setStatus(ownerId, noteId, 'active');
  await indexAfterSave(note.id, note.plainText);
  return note;
}

export function archiveNote(ownerId: string, noteId: string): Promise<NoteDTO> {
  return setStatus(ownerId, noteId, 'archived');
}

export async function toggleFavorite(ownerId: string, noteId: string): Promise<NoteDTO> {
  assertValidId(noteId);
  // Atomic pipeline update avoids a read-then-write race on the flip.
  const doc = await Note.findOneAndUpdate(
    { _id: noteId, ownerId },
    [{ $set: { isFavorite: { $not: '$isFavorite' } } }],
    { returnDocument: 'after', updatePipeline: true },
  );
  if (!doc) throw new NoteNotFoundError();
  return toDTO(doc);
}
