import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  createNote,
  listNotes,
  getNote,
  updateNote,
  trashNote,
  restoreNote,
  archiveNote,
  toggleFavorite,
  NoteNotFoundError,
  InvalidParentError,
  NoteConflictError,
} from './note.service';
import { Note } from './note.model';
import { createWorkspace, WorkspaceNotFoundError } from '../workspaces/workspace.service';
import { Workspace } from '../workspaces/workspace.model';
import { enqueueNoteIngest } from '../../jobs/noteQueue.js';
import { deleteSourceVectors } from '../../jobs/vectorCleanup.js';

vi.mock('../../jobs/noteQueue.js', () => ({
  enqueueNoteIngest: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../jobs/vectorCleanup.js', () => ({
  deleteSourceVectors: vi.fn().mockResolvedValue(undefined),
}));

const someNonEmptyDoc = { type: 'doc', content: [{ type: 'text', text: 'hello' }] };
const anotherNonEmptyDoc = { type: 'doc', content: [{ type: 'text', text: 'world' }] };

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

afterEach(async () => {
  await Note.deleteMany({});
  await Workspace.deleteMany({});
});

test('createNote defaults title to Untitled and content to an empty doc', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id });
  expect(note.title).toBe('Untitled');
  expect(note.content).toEqual({ type: 'doc', content: [] });
  expect(note.contentVersion).toBe(1);
  expect(note.status).toBe('active');
});

test('createNote propagates WorkspaceNotFoundError for a workspace not owned by the caller', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  await expect(createNote('user-B', { workspaceId: ws.id })).rejects.toThrow(
    WorkspaceNotFoundError,
  );
});

test('getNote throws not-found for a note owned by a different user', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'Mine' });
  await expect(getNote('user-B', note.id)).rejects.toThrow(NoteNotFoundError);
});

test('getNote throws not-found (not a 500) for a malformed note id', async () => {
  await expect(getNote('user-A', 'not-a-valid-id')).rejects.toThrow(NoteNotFoundError);
});

test('setting parentId to a note in a different workspace is rejected', async () => {
  const wsA = await createWorkspace('user-A', { name: 'A' });
  const wsB = await createWorkspace('user-A', { name: 'B' });
  const noteInB = await createNote('user-A', { workspaceId: wsB.id, title: 'B-note' });
  await expect(
    createNote('user-A', { workspaceId: wsA.id, title: 'A-note', parentId: noteInB.id }),
  ).rejects.toThrow(InvalidParentError);
});

test('setting parentId to a note owned by a different user is rejected', async () => {
  const wsA = await createWorkspace('user-A', { name: 'A' });
  const noteOwnedByB = await createNote('user-B', {
    workspaceId: (await createWorkspace('user-B', { name: 'B-ws' })).id,
    title: 'not yours',
  });
  await expect(
    createNote('user-A', { workspaceId: wsA.id, title: 'A-note', parentId: noteOwnedByB.id }),
  ).rejects.toThrow(InvalidParentError);
});

test('createNote rejects a parentId that does not exist', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  await expect(
    createNote('user-A', {
      workspaceId: ws.id,
      parentId: new mongoose.Types.ObjectId().toString(),
    }),
  ).rejects.toThrow(InvalidParentError);
});

test('createNote rejects an empty-string parentId instead of storing it verbatim', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  await expect(
    createNote('user-A', { workspaceId: ws.id, title: 'T', parentId: '' }),
  ).rejects.toThrow(InvalidParentError);
});

test('createNote accepts a valid parentId in the same workspace', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const parent = await createNote('user-A', { workspaceId: ws.id, title: 'Parent' });
  const child = await createNote('user-A', {
    workspaceId: ws.id,
    title: 'Child',
    parentId: parent.id,
  });
  expect(child.parentId).toBe(parent.id);
});

test('setting a note as its own grandchild creates a cycle and is rejected', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const grandparent = await createNote('user-A', { workspaceId: ws.id, title: 'GP' });
  const parent = await createNote('user-A', {
    workspaceId: ws.id,
    title: 'P',
    parentId: grandparent.id,
  });
  await expect(updateNote('user-A', grandparent.id, { parentId: parent.id })).rejects.toThrow(
    InvalidParentError,
  );
});

test('setting a note as its own parent is rejected', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'N' });
  await expect(updateNote('user-A', note.id, { parentId: note.id })).rejects.toThrow(
    InvalidParentError,
  );
});

test('updateNote can move a note to a new valid parent in the same workspace', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const newParent = await createNote('user-A', { workspaceId: ws.id, title: 'New parent' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'N' });
  const moved = await updateNote('user-A', note.id, { parentId: newParent.id });
  expect(moved.parentId).toBe(newParent.id);
});

test('updateNote can unset parentId back to root', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const parent = await createNote('user-A', { workspaceId: ws.id, title: 'Parent' });
  const child = await createNote('user-A', {
    workspaceId: ws.id,
    title: 'Child',
    parentId: parent.id,
  });
  const updated = await updateNote('user-A', child.id, { parentId: null });
  expect(updated.parentId).toBeNull();
});

test('a content update with a stale contentVersion is rejected with NoteConflictError', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'T' });
  await updateNote('user-A', note.id, {
    content: { type: 'doc', content: [] },
    contentVersion: note.contentVersion,
  });
  // note.contentVersion is now stale (server already incremented it)
  await expect(
    updateNote('user-A', note.id, {
      content: { type: 'doc', content: [] },
      contentVersion: note.contentVersion,
    }),
  ).rejects.toThrow(NoteConflictError);
});

test('a content update with the current contentVersion succeeds and bumps the version', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'T' });
  const updated = await updateNote('user-A', note.id, {
    content: { type: 'doc', content: [{ type: 'text', text: 'hello' }] },
    contentVersion: note.contentVersion,
  });
  expect(updated.contentVersion).toBe(note.contentVersion + 1);
  expect(updated.plainText).toBe('hello');
});

test('updateNote updates title without touching contentVersion', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'Original' });
  const updated = await updateNote('user-A', note.id, { title: 'Renamed' });
  expect(updated.title).toBe('Renamed');
  expect(updated.contentVersion).toBe(note.contentVersion);
});

test('trashNote then restoreNote round-trips status back to active', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'T' });
  const trashed = await trashNote('user-A', note.id);
  expect(trashed.status).toBe('trashed');
  const restored = await restoreNote('user-A', note.id);
  expect(restored.status).toBe('active');
});

test('archiveNote sets status to archived', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'T' });
  const archived = await archiveNote('user-A', note.id);
  expect(archived.status).toBe('archived');
});

test('trashNote throws not-found rather than trashing another user note', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'T' });
  await expect(trashNote('user-B', note.id)).rejects.toThrow(NoteNotFoundError);
});

test('toggleFavorite flips isFavorite on each call', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'T' });
  expect(note.isFavorite).toBe(false);
  const toggled = await toggleFavorite('user-A', note.id);
  expect(toggled.isFavorite).toBe(true);
  const toggledAgain = await toggleFavorite('user-A', note.id);
  expect(toggledAgain.isFavorite).toBe(false);
});

test('listNotes defaults to active status and is scoped to owner and workspace', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const active = await createNote('user-A', { workspaceId: ws.id, title: 'Active' });
  const toTrash = await createNote('user-A', { workspaceId: ws.id, title: 'Trashed' });
  await trashNote('user-A', toTrash.id);

  const { items } = await listNotes('user-A', { workspaceId: ws.id, limit: 10 });
  expect(items).toHaveLength(1);
  expect(items[0].id).toBe(active.id);
});

test('listNotes filters by status and isFavorite', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'T' });
  await toggleFavorite('user-A', note.id);

  const favorites = await listNotes('user-A', {
    workspaceId: ws.id,
    isFavorite: true,
    limit: 10,
  });
  expect(favorites.items).toHaveLength(1);

  const trashed = await listNotes('user-A', { workspaceId: ws.id, status: 'trashed', limit: 10 });
  expect(trashed.items).toHaveLength(0);
});

test('listNotes paginates with a cursor', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  for (let i = 0; i < 3; i++) {
    await createNote('user-A', { workspaceId: ws.id, title: `note-${i}` });
  }
  const page1 = await listNotes('user-A', { workspaceId: ws.id, limit: 2 });
  expect(page1.items).toHaveLength(2);
  expect(page1.nextCursor).not.toBeNull();

  const page2 = await listNotes('user-A', {
    workspaceId: ws.id,
    limit: 2,
    cursor: page1.nextCursor!,
  });
  expect(page2.items).toHaveLength(1);
  expect(page2.nextCursor).toBeNull();
});

test('creating a note with non-blank content enqueues note ingestion', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, content: someNonEmptyDoc });
  expect(enqueueNoteIngest).toHaveBeenCalledWith(note.id);
});

test('creating a note with blank content does not enqueue ingestion', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  await createNote('user-A', {
    workspaceId: ws.id,
    content: { type: 'doc', content: [] },
  });
  expect(enqueueNoteIngest).not.toHaveBeenCalled();
  // A brand-new note has no prior vectors — nothing to delete either.
  expect(deleteSourceVectors).not.toHaveBeenCalled();
});

test("updating a note's content enqueues ingestion", async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, content: someNonEmptyDoc });
  vi.clearAllMocks();
  await updateNote('user-A', note.id, { content: anotherNonEmptyDoc, contentVersion: 1 });
  expect(enqueueNoteIngest).toHaveBeenCalledWith(note.id);
});

test("clearing a note's content to blank on update deletes its vectors instead of enqueueing", async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, content: someNonEmptyDoc });
  vi.clearAllMocks();
  await updateNote('user-A', note.id, { content: { type: 'doc', content: [] }, contentVersion: 1 });
  expect(deleteSourceVectors).toHaveBeenCalledWith(note.id);
  expect(enqueueNoteIngest).not.toHaveBeenCalled();
});

test('trashing a note deletes its vectors synchronously, not via the queue', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, content: someNonEmptyDoc });
  await trashNote('user-A', note.id);
  expect(deleteSourceVectors).toHaveBeenCalledWith(note.id);
});

test('restoring a note re-enqueues ingestion', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, content: someNonEmptyDoc });
  await trashNote('user-A', note.id);
  vi.clearAllMocks();
  await restoreNote('user-A', note.id);
  expect(enqueueNoteIngest).toHaveBeenCalledWith(note.id);
});

test('archiving a note does not touch the index', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, content: someNonEmptyDoc });
  vi.clearAllMocks();
  await archiveNote('user-A', note.id);
  expect(enqueueNoteIngest).not.toHaveBeenCalled();
  expect(deleteSourceVectors).not.toHaveBeenCalled();
});

test('an enqueue failure is logged and does not fail the create/update call', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  vi.mocked(enqueueNoteIngest).mockRejectedValueOnce(new Error('redis down'));
  await expect(
    createNote('user-A', { workspaceId: ws.id, content: someNonEmptyDoc }),
  ).resolves.toBeDefined();
});

// Finding #4: renaming a note (no content change) must still refresh
// Qdrant's title payload, or it goes stale until some unrelated future
// content edit happens to touch the index again.
test('a title-only update reindexes the note instead of leaving its title payload stale', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, content: someNonEmptyDoc });
  vi.clearAllMocks();
  await updateNote('user-A', note.id, { title: 'Renamed' });
  expect(enqueueNoteIngest).toHaveBeenCalledWith(note.id);
});

test('a tags/parentId-only update does not touch the index', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, content: someNonEmptyDoc });
  vi.clearAllMocks();
  await updateNote('user-A', note.id, { tags: ['a'] });
  expect(enqueueNoteIngest).not.toHaveBeenCalled();
  expect(deleteSourceVectors).not.toHaveBeenCalled();
});

test('a new note has no icon, and updateNote can set and clear one', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id });
  expect(note.icon).toBeNull();

  const withIcon = await updateNote('user-A', note.id, { icon: '📚' });
  expect(withIcon.icon).toBe('📚');

  const cleared = await updateNote('user-A', note.id, { icon: null });
  expect(cleared.icon).toBeNull();
});

test('an icon-only update does not touch the index', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, content: someNonEmptyDoc });
  vi.clearAllMocks();
  await updateNote('user-A', note.id, { icon: '📚' });
  expect(enqueueNoteIngest).not.toHaveBeenCalled();
  expect(deleteSourceVectors).not.toHaveBeenCalled();
});

// Finding #3: a failed direct vector delete on trash must not lose the
// failure silently — re-enqueueing routes the retry through the
// note-ingest job's own BullMQ retry/backoff instead of leaving the
// trashed note's vectors (and search result) live forever.
test('a failed vector delete on trash re-enqueues ingestion as a retry fallback', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, content: someNonEmptyDoc });
  vi.clearAllMocks();
  vi.mocked(deleteSourceVectors).mockRejectedValueOnce(new Error('qdrant down'));

  await trashNote('user-A', note.id);

  expect(enqueueNoteIngest).toHaveBeenCalledWith(note.id);
});
