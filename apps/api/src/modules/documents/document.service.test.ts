import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  createDocument,
  listDocuments,
  getDocument,
  getDocumentFile,
  deleteDocument,
  reprocessDocument,
  DocumentNotFoundError,
} from './document.service';
import { Document } from './document.model';
import { FileTooLargeError, UnsupportedFileTypeError } from './document.upload-validation';
import type { FileStorage } from './document.storage';
import { createWorkspace } from '../workspaces/workspace.service';
import { Workspace } from '../workspaces/workspace.model';
import { enqueueDocumentIngest } from '../../jobs/documentQueue';

vi.mock('../../jobs/documentQueue', () => ({ enqueueDocumentIngest: vi.fn() }));

// Throwaway in-memory FileStorage fake — this suite never touches a real
// disk, unlike document.storage.test.ts which exercises LocalFileStorage
// directly.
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
let deps: { storage: FileStorage; maxUploadSizeBytes: number };

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(() => {
  deps = { storage: new InMemoryFileStorage(), maxUploadSizeBytes: 20 * 1024 * 1024 };
});

afterEach(async () => {
  await Document.deleteMany({});
  await Workspace.deleteMany({});
  vi.clearAllMocks();
});

test('getDocument throws not-found for a document owned by a different user', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const doc = await createDocument(
    'user-A',
    {
      workspaceId: ws.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );
  await expect(getDocument('user-B', doc.id)).rejects.toThrow(DocumentNotFoundError);
});

test('createDocument enqueues exactly one ingest job for the new document', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const doc = await createDocument(
    'user-A',
    {
      workspaceId: ws.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );
  expect(enqueueDocumentIngest).toHaveBeenCalledWith(doc.id);
  expect(doc.status).toBe('queued');
});

test('createDocument rejects an oversized file without creating a row or enqueuing a job', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  await expect(
    createDocument(
      'user-A',
      {
        workspaceId: ws.id,
        originalFileName: 'a.txt',
        mimeType: 'text/plain',
        buffer: Buffer.alloc(2000),
      },
      { ...deps, maxUploadSizeBytes: 10 },
    ),
  ).rejects.toThrow(FileTooLargeError);
  expect(enqueueDocumentIngest).not.toHaveBeenCalled();
  expect(await Document.countDocuments({})).toBe(0);
});

test('deleteDocument removes the row even if vector cleanup fails', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const doc = await createDocument(
    'user-A',
    {
      workspaceId: ws.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );
  const failingDeps = { ...deps, deleteVectors: vi.fn().mockRejectedValue(new Error('boom')) };
  await deleteDocument('user-A', doc.id, failingDeps);
  await expect(getDocument('user-A', doc.id)).rejects.toThrow(DocumentNotFoundError);
});

test('createDocument defaults title to originalFileName when omitted', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const doc = await createDocument(
    'user-A',
    {
      workspaceId: ws.id,
      originalFileName: 'report.pdf',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );
  expect(doc.title).toBe('report.pdf');
});

test('createDocument never exposes storageKey on the DTO', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const doc = await createDocument(
    'user-A',
    {
      workspaceId: ws.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );
  expect(doc).not.toHaveProperty('storageKey');
});

test('createDocument propagates UnsupportedFileTypeError for a disallowed mime type', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  await expect(
    createDocument(
      'user-A',
      {
        workspaceId: ws.id,
        originalFileName: 'a.exe',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('hi'),
      },
      deps,
    ),
  ).rejects.toThrow(UnsupportedFileTypeError);
});

test('listDocuments scopes to the workspace and paginates newest-first', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const first = await createDocument(
    'user-A',
    {
      workspaceId: ws.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('1'),
    },
    deps,
  );
  const second = await createDocument(
    'user-A',
    {
      workspaceId: ws.id,
      originalFileName: 'b.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('2'),
    },
    deps,
  );

  const page = await listDocuments('user-A', { workspaceId: ws.id, limit: 1 });
  expect(page.items).toHaveLength(1);
  expect(page.items[0].id).toBe(second.id);
  expect(page.nextCursor).toBe(second.id);

  const nextPage = await listDocuments('user-A', {
    workspaceId: ws.id,
    limit: 1,
    cursor: page.nextCursor!,
  });
  expect(nextPage.items[0].id).toBe(first.id);
  expect(nextPage.nextCursor).toBeNull();
});

test('getDocumentFile returns the stored buffer and original metadata', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const doc = await createDocument(
    'user-A',
    {
      workspaceId: ws.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hello'),
    },
    deps,
  );

  const file = await getDocumentFile('user-A', doc.id, deps);
  expect(file.buffer).toEqual(Buffer.from('hello'));
  expect(file.mimeType).toBe('text/plain');
  expect(file.originalFileName).toBe('a.txt');
});

test('createDocument marks the row failed instead of throwing when enqueue fails', async () => {
  vi.mocked(enqueueDocumentIngest).mockRejectedValueOnce(new Error('Redis unavailable'));
  const ws = await createWorkspace('user-A', { name: 'WS' });

  const doc = await createDocument(
    'user-A',
    {
      workspaceId: ws.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );

  expect(doc.status).toBe('failed');
  expect(doc.processingError).toBeTruthy();

  const row = await Document.findById(doc.id);
  expect(row!.status).toBe('failed');
  expect(row!.processingError).toBeTruthy();
});

test('reprocessDocument marks the row failed instead of throwing when enqueue fails', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const doc = await createDocument(
    'user-A',
    {
      workspaceId: ws.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );
  await Document.updateOne(
    { _id: doc.id },
    { $set: { status: 'failed', processingError: 'oops' } },
  );

  vi.mocked(enqueueDocumentIngest).mockRejectedValueOnce(new Error('Redis unavailable'));
  const result = await reprocessDocument('user-A', doc.id);

  expect(result.status).toBe('failed');
  expect(result.processingError).toBeTruthy();

  const row = await Document.findById(doc.id);
  expect(row!.status).toBe('failed');
  expect(row!.processingError).toBeTruthy();
});

test('reprocessDocument resets status to queued, clears processingError, and re-enqueues', async () => {
  const ws = await createWorkspace('user-A', { name: 'WS' });
  const doc = await createDocument(
    'user-A',
    {
      workspaceId: ws.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );
  await Document.updateOne(
    { _id: doc.id },
    { $set: { status: 'failed', processingError: 'oops' } },
  );

  const result = await reprocessDocument('user-A', doc.id);
  expect(result.status).toBe('queued');
  expect(result.processingError).toBeNull();
  expect(enqueueDocumentIngest).toHaveBeenCalledWith(doc.id);
});
