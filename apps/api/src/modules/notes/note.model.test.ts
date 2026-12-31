import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Note } from './note.model.js';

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
});

test('Note document with empty plainText and title saves without validation error', async () => {
  const doc = await Note.create({
    ownerId: 'user-123',
    workspaceId: 'ws-123',
    parentId: null,
    title: '',
    content: { type: 'doc', content: [] },
    plainText: '',
  });

  expect(doc.ownerId).toBe('user-123');
  expect(doc.workspaceId).toBe('ws-123');
  expect(doc.title).toBe('');
  expect(doc.plainText).toBe('');
  expect(doc.status).toBe('active');
  expect(doc.icon).toBeNull();
});
