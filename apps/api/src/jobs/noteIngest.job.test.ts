import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { processNoteIngestJob } from './noteIngest.job';
import { Note } from '../modules/notes/note.model';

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
  vi.clearAllMocks();
});

test('a missing note deletes any orphaned vectors and returns', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  await processNoteIngestJob('000000000000000000000000', {
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });
  expect(fetchImpl).toHaveBeenCalledWith(
    'http://ai/internal/notes/000000000000000000000000/vectors',
    expect.objectContaining({ method: 'DELETE' }),
  );
});

test('a trashed note deletes vectors instead of ingesting', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    content: {},
    plainText: 'hi',
    status: 'trashed',
  });
  const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  await processNoteIngestJob(note.id, {
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });
  expect(fetchImpl).toHaveBeenCalledWith(
    `http://ai/internal/notes/${note.id}/vectors`,
    expect.objectContaining({ method: 'DELETE' }),
  );
});

test('an active note POSTs its current title/plainText to the ingest endpoint', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    title: 'T',
    content: {},
    plainText: 'hi',
    status: 'active',
  });
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ chunk_count: 1 }), { status: 200 }));
  await processNoteIngestJob(note.id, {
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });
  const [url, opts] = fetchImpl.mock.calls[0];
  expect(url).toBe('http://ai/internal/notes/ingest');
  expect(JSON.parse(opts.body)).toEqual({
    note_id: note.id,
    owner_id: 'u1',
    workspace_id: 'w1',
    title: 'T',
    plain_text: 'hi',
  });
  // No staleness recheck needed (and no extra DELETE call) when the note is
  // still active by the time the response lands.
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test('a note trashed while the ingest request was in flight has its fresh vectors cleaned up', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    content: {},
    plainText: 'hi',
    status: 'active',
  });
  const fetchImpl = vi.fn().mockImplementation(async (_url: string, opts: { method?: string }) => {
    if (opts.method === 'DELETE') {
      return new Response(null, { status: 200 });
    }
    // Simulates a workspace/account delete (or a direct trash) landing
    // between this job's pre-flight check and the AI service's response.
    await Note.updateOne({ _id: note.id }, { $set: { status: 'trashed' } });
    return new Response(JSON.stringify({ chunk_count: 1 }), { status: 200 });
  });
  await processNoteIngestJob(note.id, {
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });
  expect(fetchImpl).toHaveBeenCalledWith(
    `http://ai/internal/notes/${note.id}/vectors`,
    expect.objectContaining({ method: 'DELETE' }),
  );
});

test('a note deleted while the ingest request was in flight has its fresh vectors cleaned up', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    content: {},
    plainText: 'hi',
    status: 'active',
  });
  const fetchImpl = vi.fn().mockImplementation(async (_url: string, opts: { method?: string }) => {
    if (opts.method === 'DELETE') {
      return new Response(null, { status: 200 });
    }
    await Note.deleteOne({ _id: note.id });
    return new Response(JSON.stringify({ chunk_count: 1 }), { status: 200 });
  });
  await processNoteIngestJob(note.id, {
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });
  expect(fetchImpl).toHaveBeenCalledWith(
    `http://ai/internal/notes/${note.id}/vectors`,
    expect.objectContaining({ method: 'DELETE' }),
  );
});

test('a 422 response is logged and swallowed, not thrown', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    content: {},
    plainText: 'hi',
    status: 'active',
  });
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ detail: 'bad' }), { status: 422 }));
  await expect(
    processNoteIngestJob(note.id, {
      aiServiceUrl: 'http://ai',
      internalServiceSecret: 's',
      fetchImpl,
    }),
  ).resolves.toBeUndefined();
});

test('a 500 response throws so BullMQ retries', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'w1',
    content: {},
    plainText: 'hi',
    status: 'active',
  });
  const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
  await expect(
    processNoteIngestJob(note.id, {
      aiServiceUrl: 'http://ai',
      internalServiceSecret: 's',
      fetchImpl,
    }),
  ).rejects.toThrow();
});
