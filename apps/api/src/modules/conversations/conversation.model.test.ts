import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Conversation } from './conversation.model.js';
import { Message } from './message.model.js';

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
  await Conversation.deleteMany({});
  await Message.deleteMany({});
});

test('Conversation document saves with a workspace scope and empty sourceIds', async () => {
  const doc = await Conversation.create({
    ownerId: 'user-123',
    workspaceId: 'ws-123',
    title: 'New conversation',
    scope: { type: 'workspace', sourceIds: [] },
  });

  expect(doc.ownerId).toBe('user-123');
  expect(doc.scope.type).toBe('workspace');
  expect(doc.scope.sourceIds).toEqual([]);
});

test('Message document saves with default empty sources', async () => {
  const doc = await Message.create({
    conversationId: 'conv-123',
    ownerId: 'user-123',
    role: 'user',
    content: 'hello',
  });

  expect(doc.role).toBe('user');
  expect(doc.sources).toEqual([]);
});
