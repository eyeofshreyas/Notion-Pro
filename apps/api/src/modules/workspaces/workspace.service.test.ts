import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  createWorkspace,
  listWorkspaces,
  getWorkspace,
  updateWorkspace,
  deleteWorkspace,
  forceDeleteWorkspace,
  WorkspaceNotFoundError,
  WorkspaceNotEmptyError,
} from './workspace.service';
import { Workspace } from './workspace.model';
import { createNote } from '../notes/note.service';
import { Note } from '../notes/note.model';
import { Document } from '../documents/document.model';
import type { FileStorage } from '../documents/document.storage';
import { Conversation } from '../conversations/conversation.model';
import { Message } from '../conversations/message.model';
import { Summary } from '../ai-tools/summary.model';
import { deleteDocumentVectors } from '../../jobs/vectorCleanup.js';

vi.mock('../../jobs/vectorCleanup.js', () => ({
  deleteDocumentVectors: vi.fn().mockResolvedValue(undefined),
  deleteSourceVectors: vi.fn().mockResolvedValue(undefined),
}));

// Throwaway in-memory FileStorage fake — copied verbatim from
// document.service.test.ts rather than shared, since it's a small test
// double with exactly one other consumer.
class InMemoryFileStorage implements FileStorage {
  private files = new Map<string, Buffer>();
  private nextId = 0;

  async put(buffer: Buffer): Promise<string> {
    const key = `key-${this.nextId++}`;
    this.files.set(key, buffer);
    return key;
  }

  async get(storageKey: string): Promise<Buffer> {
    const buffer = this.files.get(storageKey);
    if (!buffer) throw new Error('document not found');
    return buffer;
  }

  async delete(storageKey: string): Promise<void> {
    if (!this.files.has(storageKey)) throw new Error('document not found');
    this.files.delete(storageKey);
  }
}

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
  await Workspace.deleteMany({});
  await Note.deleteMany({});
  await Document.deleteMany({});
  await Conversation.deleteMany({});
  await Message.deleteMany({});
  await Summary.deleteMany({});
  vi.clearAllMocks();
});

test('createWorkspace stores a workspace scoped to its owner', async () => {
  const ws = await createWorkspace('user-A', { name: "Alice's workspace" });
  expect(ws.name).toBe("Alice's workspace");
  expect(ws.ownerId).toBe('user-A');
  expect(typeof ws.id).toBe('string');
});

test('getWorkspace returns the workspace for its owner', async () => {
  const ws = await createWorkspace('user-A', { name: "Alice's workspace" });
  const found = await getWorkspace('user-A', ws.id);
  expect(found.id).toBe(ws.id);
});

test('getWorkspace throws not-found for a workspace owned by a different user', async () => {
  const ws = await createWorkspace('user-A', { name: "Alice's workspace" });
  await expect(getWorkspace('user-B', ws.id)).rejects.toThrow(WorkspaceNotFoundError);
});

test('getWorkspace throws not-found for a nonexistent workspace id', async () => {
  await expect(getWorkspace('user-A', new mongoose.Types.ObjectId().toString())).rejects.toThrow(
    WorkspaceNotFoundError,
  );
});

test('getWorkspace throws not-found (not a 500) for a malformed workspace id', async () => {
  await expect(getWorkspace('user-A', 'not-a-valid-id')).rejects.toThrow(WorkspaceNotFoundError);
});

test('listWorkspaces for user B never returns user A workspace', async () => {
  await createWorkspace('user-A', { name: "Alice's workspace" });
  const { items } = await listWorkspaces('user-B', { limit: 10 });
  expect(items).toHaveLength(0);
});

test('listWorkspaces paginates with a cursor', async () => {
  for (let i = 0; i < 3; i++) {
    await createWorkspace('user-A', { name: `workspace-${i}` });
  }
  const page1 = await listWorkspaces('user-A', { limit: 2 });
  expect(page1.items).toHaveLength(2);
  expect(page1.nextCursor).not.toBeNull();

  const page2 = await listWorkspaces('user-A', { limit: 2, cursor: page1.nextCursor! });
  expect(page2.items).toHaveLength(1);
  expect(page2.nextCursor).toBeNull();
});

test('updateWorkspace updates a workspace owned by the caller', async () => {
  const ws = await createWorkspace('user-A', { name: 'original' });
  const updated = await updateWorkspace('user-A', ws.id, { name: 'renamed' });
  expect(updated.name).toBe('renamed');
});

test('updateWorkspace throws not-found rather than updating another user workspace', async () => {
  const ws = await createWorkspace('user-A', { name: "Alice's workspace" });
  await expect(updateWorkspace('user-B', ws.id, { name: 'hijacked' })).rejects.toThrow(
    WorkspaceNotFoundError,
  );
  const stillOriginal = await getWorkspace('user-A', ws.id);
  expect(stillOriginal.name).toBe("Alice's workspace");
});

test('deleteWorkspace throws not-found rather than deleting another user workspace', async () => {
  const ws = await createWorkspace('user-A', { name: "Alice's workspace" });
  await expect(
    deleteWorkspace('user-B', ws.id, { storage: new InMemoryFileStorage() }),
  ).rejects.toThrow(WorkspaceNotFoundError);
  await expect(getWorkspace('user-A', ws.id)).resolves.toBeDefined(); // still there
});

test('deleteWorkspace removes a workspace owned by the caller', async () => {
  const ws = await createWorkspace('user-A', { name: "Alice's workspace" });
  await deleteWorkspace('user-A', ws.id, { storage: new InMemoryFileStorage() });
  await expect(getWorkspace('user-A', ws.id)).rejects.toThrow(WorkspaceNotFoundError);
});

test('deleteWorkspace refuses to delete a workspace that still has notes in it', async () => {
  const ws = await createWorkspace('user-A', { name: "Alice's workspace" });
  await createNote('user-A', { workspaceId: ws.id, title: 'A page' });

  await expect(
    deleteWorkspace('user-A', ws.id, { storage: new InMemoryFileStorage() }),
  ).rejects.toThrow(WorkspaceNotEmptyError);
  // Refused, not cascaded — the workspace is still there afterward.
  await expect(getWorkspace('user-A', ws.id)).resolves.toBeDefined();
});

test('deleteWorkspace still refuses a non-empty workspace when called with a differently-cased id', async () => {
  const ws = await createWorkspace('user-A', { name: "Alice's workspace" });
  // Notes are stored under ws.id's canonical (lowercase) form. A caller
  // passing an uppercase-hex variant of the same ObjectId is still a valid
  // id by Types.ObjectId.isValid, but a naive String-field query for it
  // would match nothing — the guard must resolve the canonical id first.
  const differentlyCasedId = ws.id.toUpperCase();
  await createNote('user-A', { workspaceId: ws.id, title: 'A page' });

  await expect(
    deleteWorkspace('user-A', differentlyCasedId, { storage: new InMemoryFileStorage() }),
  ).rejects.toThrow(WorkspaceNotEmptyError);
  // Refused, not cascaded — the workspace and its note are still there.
  await expect(getWorkspace('user-A', ws.id)).resolves.toBeDefined();
  expect(await Note.countDocuments({ workspaceId: ws.id })).toBe(1);
});

test("deleteWorkspace cleans up a document's file and vectors along with it", async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const storage = new InMemoryFileStorage();
  const key = await storage.put(Buffer.from('x'));
  const doc = await Document.create({
    ownerId: 'user-A',
    workspaceId: ws.id,
    title: 'T',
    originalFileName: 'f.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1,
    storageKey: key,
    status: 'completed',
    chunkCount: 1,
  });

  await deleteWorkspace('user-A', ws.id, { storage });

  expect(await Document.findById(doc._id)).toBeNull();
  await expect(getWorkspace('user-A', ws.id)).rejects.toThrow(WorkspaceNotFoundError);
});

test('deleteWorkspace deletes conversations, messages, and ai-tool artifacts scoped to the workspace', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const convo = await Conversation.create({
    ownerId: 'user-A',
    workspaceId: ws.id,
    title: 'C',
    scope: { type: 'workspace' },
  });
  await Message.create({
    conversationId: convo._id.toString(),
    ownerId: 'user-A',
    role: 'user',
    content: 'hi',
  });
  await Summary.create({
    ownerId: 'user-A',
    workspaceId: ws.id,
    sourceType: 'note',
    sourceId: 'x',
    content: 'c',
  });

  await deleteWorkspace('user-A', ws.id, { storage: new InMemoryFileStorage() });

  expect(await Conversation.countDocuments({ workspaceId: ws.id })).toBe(0);
  expect(await Message.countDocuments({ conversationId: convo._id.toString() })).toBe(0);
  expect(await Summary.countDocuments({ workspaceId: ws.id })).toBe(0);
});

test('deleteWorkspace is retry-safe after a partial cleanup failure', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  await Document.create({
    ownerId: 'user-A',
    workspaceId: ws.id,
    title: 'T',
    originalFileName: 'f.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1,
    storageKey: 'missing-key',
    status: 'completed',
    chunkCount: 1,
  });
  // storage.delete on a key that was never put() throws inside
  // InMemoryFileStorage — cleanupDocumentArtifacts must log-and-swallow it,
  // not propagate, so the delete still completes.

  await expect(
    deleteWorkspace('user-A', ws.id, { storage: new InMemoryFileStorage() }),
  ).resolves.not.toThrow();
  await expect(getWorkspace('user-A', ws.id)).rejects.toThrow(WorkspaceNotFoundError);
});

test('deleteWorkspace deletes a document row before cleaning up its vectors, so an in-flight ingest job can no longer find it and treat it as a fresh completion', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const storage = new InMemoryFileStorage();
  const key = await storage.put(Buffer.from('x'));
  const doc = await Document.create({
    ownerId: 'user-A',
    workspaceId: ws.id,
    title: 'T',
    originalFileName: 'f.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1,
    storageKey: key,
    status: 'processing',
    chunkCount: 0,
  });

  vi.mocked(deleteDocumentVectors).mockImplementationOnce(async (documentId: string) => {
    // By the time vector cleanup runs, the row must already be gone — that's
    // what lets a concurrent, in-flight ingest job's own staleness check
    // (documentIngest.job.ts's `stillExists`) catch the race instead of
    // writing a "completed" status with vectors this cleanup already missed.
    expect(await Document.exists({ _id: documentId })).toBeNull();
  });

  await deleteWorkspace('user-A', ws.id, { storage });

  expect(deleteDocumentVectors).toHaveBeenCalledWith(doc._id.toString());
});

test('forceDeleteWorkspace deletes a workspace that still has notes, including the notes', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const note = await createNote('user-A', { workspaceId: ws.id, title: 'N' });

  await forceDeleteWorkspace('user-A', ws.id, { storage: new InMemoryFileStorage() });

  expect(await Note.findById(note.id)).toBeNull();
  await expect(getWorkspace('user-A', ws.id)).rejects.toThrow(WorkspaceNotFoundError);
});
