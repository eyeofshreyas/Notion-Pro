import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { processDocumentIngestJob } from './documentIngest.job';
import { Document } from '../modules/documents/document.model';
import type { FileStorage } from '../modules/documents/document.storage';

// Throwaway fake, same pattern as document.service.test.ts's InMemoryFileStorage
// — this suite never touches a real disk.
const fakeStorage: FileStorage = {
  put: vi.fn().mockResolvedValue('key'),
  get: vi.fn().mockResolvedValue(Buffer.from('hello world')),
  delete: vi.fn(),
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

test('a successful ingest marks the document completed with page/chunk counts', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    title: 'T',
    originalFileName: 'a.txt',
    mimeType: 'text/plain',
    sizeBytes: 2,
    storageKey: 'k',
    status: 'queued',
    chunkCount: 0,
  });
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ page_count: null, chunk_count: 3 }), { status: 200 }),
    );
  await processDocumentIngestJob(doc.id, {
    storage: fakeStorage,
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });
  const updated = await Document.findById(doc.id);
  expect(updated!.status).toBe('completed');
  expect(updated!.chunkCount).toBe(3);
});

test('a failed ingest marks the document failed with the error detail', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    title: 'T',
    originalFileName: 'a.txt',
    mimeType: 'text/plain',
    sizeBytes: 2,
    storageKey: 'k',
    status: 'queued',
    chunkCount: 0,
  });
  const fetchImpl = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ detail: 'No extractable text found in document' }), {
      status: 422,
    }),
  );
  await processDocumentIngestJob(doc.id, {
    storage: fakeStorage,
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });
  const updated = await Document.findById(doc.id);
  expect(updated!.status).toBe('failed');
  expect(updated!.processingError).toContain('No extractable text');
});

test('a deleted-mid-flight document is left alone, not resurrected', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    title: 'T',
    originalFileName: 'a.txt',
    mimeType: 'text/plain',
    sizeBytes: 2,
    storageKey: 'k',
    status: 'queued',
    chunkCount: 0,
  });
  await Document.deleteOne({ _id: doc.id });
  const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  await processDocumentIngestJob(doc.id, {
    storage: fakeStorage,
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });
  // Nothing was ever ingested, but cleanup is best-effort and idempotent —
  // call it anyway in case vectors from an earlier attempt are orphaned.
  expect(fetchImpl).toHaveBeenCalledWith(
    `http://ai/internal/documents/${doc.id}/vectors`,
    expect.objectContaining({ method: 'DELETE' }),
  );
  expect(await Document.findById(doc.id)).toBeNull();
});

test('a failed vector cleanup for a deleted document does not throw', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    title: 'T',
    originalFileName: 'a.txt',
    mimeType: 'text/plain',
    sizeBytes: 2,
    storageKey: 'k',
    status: 'queued',
    chunkCount: 0,
  });
  await Document.deleteOne({ _id: doc.id });
  const fetchImpl = vi.fn().mockRejectedValue(new Error('network down'));
  await expect(
    processDocumentIngestJob(doc.id, {
      storage: fakeStorage,
      aiServiceUrl: 'http://ai',
      internalServiceSecret: 's',
      fetchImpl,
    }),
  ).resolves.toBeUndefined();
});

test('a network failure throws instead of writing failed, so BullMQ can retry', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    title: 'T',
    originalFileName: 'a.txt',
    mimeType: 'text/plain',
    sizeBytes: 2,
    storageKey: 'k',
    status: 'queued',
    chunkCount: 0,
  });
  const fetchImpl = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
  await expect(
    processDocumentIngestJob(doc.id, {
      storage: fakeStorage,
      aiServiceUrl: 'http://ai',
      internalServiceSecret: 's',
      fetchImpl,
    }),
  ).rejects.toThrow();
  const updated = await Document.findById(doc.id);
  expect(updated!.status).toBe('processing'); // left as-is, not marked failed on a transient error
});

test('a non-422 error status throws instead of writing failed', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    title: 'T',
    originalFileName: 'a.txt',
    mimeType: 'text/plain',
    sizeBytes: 2,
    storageKey: 'k',
    status: 'queued',
    chunkCount: 0,
  });
  const fetchImpl = vi.fn().mockResolvedValue(new Response('internal error', { status: 503 }));
  await expect(
    processDocumentIngestJob(doc.id, {
      storage: fakeStorage,
      aiServiceUrl: 'http://ai',
      internalServiceSecret: 's',
      fetchImpl,
    }),
  ).rejects.toThrow();
  const updated = await Document.findById(doc.id);
  expect(updated!.status).toBe('processing');
});

test('a document deleted mid-flight between the request and the write-back is not resurrected', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    title: 'T',
    originalFileName: 'a.txt',
    mimeType: 'text/plain',
    sizeBytes: 2,
    storageKey: 'k',
    status: 'queued',
    chunkCount: 0,
  });
  const fetchImpl = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'DELETE') {
      return new Response(null, { status: 200 });
    }
    // Simulate the owner deleting the document while the AI service call is in flight.
    await Document.deleteOne({ _id: doc.id });
    return new Response(JSON.stringify({ page_count: 1, chunk_count: 5 }), { status: 200 });
  });
  await processDocumentIngestJob(doc.id, {
    storage: fakeStorage,
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });
  expect(await Document.findById(doc.id)).toBeNull();
  // The ingest call already succeeded and would have upserted vectors before
  // this race was noticed — those vectors are now orphaned, so cleanup must run.
  expect(fetchImpl).toHaveBeenCalledWith(
    `http://ai/internal/documents/${doc.id}/vectors`,
    expect.objectContaining({ method: 'DELETE' }),
  );
});
