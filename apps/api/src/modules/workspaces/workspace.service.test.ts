import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  createWorkspace,
  listWorkspaces,
  getWorkspace,
  updateWorkspace,
  deleteWorkspace,
  WorkspaceNotFoundError,
  WorkspaceNotEmptyError,
} from './workspace.service';
import { Workspace } from './workspace.model';
import { createNote } from '../notes/note.service';
import { Note } from '../notes/note.model';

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
  await expect(deleteWorkspace('user-B', ws.id)).rejects.toThrow(WorkspaceNotFoundError);
  await expect(getWorkspace('user-A', ws.id)).resolves.toBeDefined(); // still there
});

test('deleteWorkspace removes a workspace owned by the caller', async () => {
  const ws = await createWorkspace('user-A', { name: "Alice's workspace" });
  await deleteWorkspace('user-A', ws.id);
  await expect(getWorkspace('user-A', ws.id)).rejects.toThrow(WorkspaceNotFoundError);
});

test('deleteWorkspace refuses to delete a workspace that still has notes in it', async () => {
  const ws = await createWorkspace('user-A', { name: "Alice's workspace" });
  await createNote('user-A', { workspaceId: ws.id, title: 'A page' });

  await expect(deleteWorkspace('user-A', ws.id)).rejects.toThrow(WorkspaceNotEmptyError);
  // Refused, not cascaded — the workspace is still there afterward.
  await expect(getWorkspace('user-A', ws.id)).resolves.toBeDefined();
});
