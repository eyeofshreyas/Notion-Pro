import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { AppEnv } from '../config/env';
import { createWorker, createNoteWorker } from './worker';
import { Document } from '../modules/documents/document.model';

vi.mock('bullmq', () => ({
  Worker: vi.fn(function () {
    return { on: vi.fn() };
  }),
}));
vi.mock('ioredis', () => ({
  Redis: vi.fn(function () {
    return { disconnect: vi.fn() };
  }),
}));

const testEnv: AppEnv = {
  NODE_ENV: 'test',
  PORT: 4000,
  MONGODB_URI: 'mongodb://localhost/test',
  REDIS_URL: 'redis://localhost:6379',
  QDRANT_URL: 'http://localhost:6333',
  JWT_ACCESS_SECRET: 'a',
  JWT_REFRESH_SECRET: 'b',
  AI_SERVICE_URL: 'http://localhost:8000',
  INTERNAL_SERVICE_SECRET: 'c',
  STORAGE_LOCAL_DIR: './data/uploads',
  MAX_UPLOAD_SIZE_BYTES: 20971520,
};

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
  await Document.deleteMany({});
  vi.clearAllMocks();
});

test('createWorker constructs a BullMQ Worker for the document-ingest queue', () => {
  createWorker(testEnv);

  // ioredis owns REDIS_URL parsing — no manual host/port reconstruction,
  // and no real network call since both bullmq and ioredis are mocked.
  expect(Redis).toHaveBeenCalledWith(
    testEnv.REDIS_URL,
    expect.objectContaining({ maxRetriesPerRequest: null }),
  );

  const redisInstance = vi.mocked(Redis).mock.instances[0];
  expect(Worker).toHaveBeenCalledWith(
    'document-ingest',
    expect.any(Function),
    expect.objectContaining({ connection: redisInstance }),
  );
});

test('disconnects its own redis connection when the worker closes', () => {
  const worker = createWorker(testEnv);
  const redisInstance = vi.mocked(Redis).mock.results.at(-1)?.value;

  // BullMQ marks a connection we construct ourselves as "shared" and
  // skips disconnecting it on close — without this listener the process
  // would hang after SIGTERM even though the worker reports closed.
  const closedCall = vi.mocked(worker.on).mock.calls.find(([event]) => event === 'closed') as
    [string, () => void] | undefined;
  closedCall?.[1]();

  expect(redisInstance.disconnect).toHaveBeenCalled();
});

test('createNoteWorker constructs a BullMQ Worker for the note-ingest queue', () => {
  createNoteWorker(testEnv);

  expect(Redis).toHaveBeenCalledWith(
    testEnv.REDIS_URL,
    expect.objectContaining({ maxRetriesPerRequest: null }),
  );

  const redisInstance = vi.mocked(Redis).mock.instances[0];
  expect(Worker).toHaveBeenCalledWith(
    'note-ingest',
    expect.any(Function),
    expect.objectContaining({ connection: redisInstance }),
  );
});

test('createNoteWorker disconnects its own redis connection when the worker closes', () => {
  const worker = createNoteWorker(testEnv);
  const redisInstance = vi.mocked(Redis).mock.results.at(-1)?.value;

  const closedCall = vi.mocked(worker.on).mock.calls.find(([event]) => event === 'closed') as
    [string, () => void] | undefined;
  closedCall?.[1]();

  expect(redisInstance.disconnect).toHaveBeenCalled();
});

function getOnFailedHandler(worker: Worker): (job: unknown, err: Error) => Promise<void> {
  const call = vi.mocked(worker.on).mock.calls.find(([event]) => event === 'failed') as
    [string, (job: unknown, err: Error) => Promise<void>] | undefined;
  if (!call) throw new Error('worker did not register a failed handler');
  return call[1];
}

test('writes the document failed only once BullMQ has exhausted all attempts', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    title: 'T',
    originalFileName: 'a.txt',
    mimeType: 'text/plain',
    sizeBytes: 2,
    storageKey: 'k',
    status: 'processing',
    chunkCount: 0,
  });
  const worker = createWorker(testEnv);
  const onFailed = getOnFailedHandler(worker);
  const job = { data: { documentId: doc.id }, attemptsMade: 3, opts: { attempts: 3 } };
  await onFailed(job, new Error('ECONNREFUSED'));
  const updated = await Document.findById(doc.id);
  expect(updated!.status).toBe('failed');
  // The raw error message is never written to a user-visible field — only
  // a fixed, generic message. The real error is logged server-side instead.
  expect(updated!.processingError).toBe('Document processing failed after multiple attempts');
});

test('a failure while recording the exhausted-retry failure does not throw', async () => {
  const worker = createWorker(testEnv);
  const onFailed = getOnFailedHandler(worker);
  // An invalid ObjectId makes Document.updateOne throw a CastError —
  // BullMQ's emit() doesn't catch a listener's rejection, so the handler
  // must swallow this itself rather than let it propagate.
  const job = {
    data: { documentId: 'not-a-valid-object-id' },
    attemptsMade: 3,
    opts: { attempts: 3 },
  };
  await expect(onFailed(job, new Error('ECONNREFUSED'))).resolves.toBeUndefined();
});

test('leaves the document processing while BullMQ still has retries left', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    title: 'T',
    originalFileName: 'a.txt',
    mimeType: 'text/plain',
    sizeBytes: 2,
    storageKey: 'k',
    status: 'processing',
    chunkCount: 0,
  });
  const worker = createWorker(testEnv);
  const onFailed = getOnFailedHandler(worker);
  const job = { data: { documentId: doc.id }, attemptsMade: 1, opts: { attempts: 3 } };
  await onFailed(job, new Error('ECONNREFUSED'));
  const updated = await Document.findById(doc.id);
  expect(updated!.status).toBe('processing');
});
