import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  createConversation,
  listConversations,
  getConversation,
  deleteConversation,
  ConversationNotFoundError,
  InvalidSourceScopeError,
} from './conversation.service';
import { Conversation } from './conversation.model';
import { Message } from './message.model';
import { Note } from '../notes/note.model';
import { Workspace, type IWorkspace } from '../workspaces/workspace.model';
import { WorkspaceNotFoundError } from '../workspaces/workspace.service';

let mongod: MongoMemoryServer;
let ws: IWorkspace & { id: string };

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  const doc = await Workspace.create({ ownerId: 'u1', name: 'WS' });
  ws = Object.assign(doc, { id: doc._id.toString() });
});

afterEach(async () => {
  await Conversation.deleteMany({});
  await Message.deleteMany({});
  await Note.deleteMany({});
  await Workspace.deleteMany({});
});

test('createConversation defaults scope to workspace when omitted', async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  expect(conv.scope).toEqual({ type: 'workspace', sourceIds: [] });
  expect(conv.title).toBe('New conversation');
});

test('createConversation throws WorkspaceNotFoundError for a workspace the caller does not own', async () => {
  await expect(
    createConversation('other-user', { workspaceId: ws.id }),
  ).rejects.toBeInstanceOf(WorkspaceNotFoundError);
});

test('createConversation accepts selected_sources scope when every source is owned by the caller', async () => {
  const note = await Note.create({
    ownerId: 'u1', workspaceId: ws.id, title: 'N', content: {}, plainText: '',
  });
  const conv = await createConversation('u1', {
    workspaceId: ws.id,
    scope: { type: 'selected_sources', sourceIds: [note._id.toString()] },
  });
  expect(conv.scope).toEqual({ type: 'selected_sources', sourceIds: [note._id.toString()] });
});

test('createConversation rejects selected_sources scope naming a source the caller does not own', async () => {
  const note = await Note.create({
    ownerId: 'someone-else', workspaceId: ws.id, title: 'N', content: {}, plainText: '',
  });
  await expect(
    createConversation('u1', {
      workspaceId: ws.id,
      scope: { type: 'selected_sources', sourceIds: [note._id.toString()] },
    }),
  ).rejects.toBeInstanceOf(InvalidSourceScopeError);
});

test('createConversation rejects an empty selected_sources list', async () => {
  await expect(
    createConversation('u1', {
      workspaceId: ws.id,
      scope: { type: 'selected_sources', sourceIds: [] },
    }),
  ).rejects.toBeInstanceOf(InvalidSourceScopeError);
});

test('listConversations returns conversations for the workspace, most recently updated first', async () => {
  const a = await createConversation('u1', { workspaceId: ws.id, title: 'A' });
  const b = await createConversation('u1', { workspaceId: ws.id, title: 'B' });
  await Conversation.findByIdAndUpdate(a.id, { updatedAt: new Date(Date.now() + 1000) });

  const { items } = await listConversations('u1', { workspaceId: ws.id, limit: 20 });

  expect(items.map((c) => c.id)).toEqual([a.id, b.id]);
});

test("getConversation returns another user's conversation as not found", async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  await expect(getConversation('other-user', conv.id)).rejects.toBeInstanceOf(
    ConversationNotFoundError,
  );
});

test('getConversation returns messages oldest-first', async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  await Message.create({ conversationId: conv.id, ownerId: 'u1', role: 'user', content: 'first' });
  await Message.create({ conversationId: conv.id, ownerId: 'u1', role: 'assistant', content: 'second' });

  const { messages } = await getConversation('u1', conv.id);

  expect(messages.map((m) => m.content)).toEqual(['first', 'second']);
});

test('getConversation caps messages at the 50 most recent', async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  for (let i = 0; i < 55; i++) {
    await Message.create({ conversationId: conv.id, ownerId: 'u1', role: 'user', content: `m${i}` });
  }

  const { messages } = await getConversation('u1', conv.id);

  expect(messages).toHaveLength(50);
  expect(messages[messages.length - 1].content).toBe('m54');
});

test('deleteConversation removes the conversation and its messages', async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  await Message.create({ conversationId: conv.id, ownerId: 'u1', role: 'user', content: 'hi' });

  await deleteConversation('u1', conv.id);

  expect(await Conversation.findById(conv.id)).toBeNull();
  expect(await Message.countDocuments({ conversationId: conv.id })).toBe(0);
});

test("deleteConversation throws ConversationNotFoundError for another user's conversation", async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  await expect(deleteConversation('other-user', conv.id)).rejects.toBeInstanceOf(
    ConversationNotFoundError,
  );
});
