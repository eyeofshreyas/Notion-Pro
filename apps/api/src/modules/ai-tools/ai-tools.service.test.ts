import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  resolveSourceForAiTools,
  callAiTool,
  generateSummary,
  createSummary,
  listSummaries,
  deleteSummary,
  EmptySourceContentError,
  ChatServiceUnavailableError,
  AiToolRecordNotFoundError,
} from './ai-tools.service';
import { Note } from '../notes/note.model';
import { Document } from '../documents/document.model';
import { NoteNotFoundError } from '../notes/note.service';
import { DocumentNotFoundError } from '../documents/document.service';
import { Summary } from './summary.model';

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
  await Document.deleteMany({});
  await Summary.deleteMany({});
});

test("resolveSourceForAiTools returns a note's plainText as content", async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello world',
  });
  const result = await resolveSourceForAiTools('u1', 'note', note._id.toString(), true);
  expect(result).toEqual({ title: 'N', workspaceId: 'ws1', content: 'hello world' });
});

test('resolveSourceForAiTools throws EmptySourceContentError for a blank note', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: '   ',
  });
  await expect(
    resolveSourceForAiTools('u1', 'note', note._id.toString(), true),
  ).rejects.toBeInstanceOf(EmptySourceContentError);
});

test("resolveSourceForAiTools throws NoteNotFoundError for another user's note", async () => {
  const note = await Note.create({
    ownerId: 'someone-else',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hi',
  });
  await expect(
    resolveSourceForAiTools('u1', 'note', note._id.toString(), true),
  ).rejects.toBeInstanceOf(NoteNotFoundError);
});

test('resolveSourceForAiTools returns null content for a completed document', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'D',
    originalFileName: 'f.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 10,
    storageKey: 'k',
    status: 'completed',
    chunkCount: 3,
  });
  const result = await resolveSourceForAiTools('u1', 'document', doc._id.toString(), true);
  expect(result).toEqual({ title: 'D', workspaceId: 'ws1', content: null });
});

test('resolveSourceForAiTools throws EmptySourceContentError for a document with zero chunks', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'D',
    originalFileName: 'f.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 10,
    storageKey: 'k',
    status: 'completed',
    chunkCount: 0,
  });
  await expect(
    resolveSourceForAiTools('u1', 'document', doc._id.toString(), true),
  ).rejects.toBeInstanceOf(EmptySourceContentError);
});

test('resolveSourceForAiTools throws EmptySourceContentError for a document still processing', async () => {
  const doc = await Document.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'D',
    originalFileName: 'f.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 10,
    storageKey: 'k',
    status: 'processing',
    chunkCount: 0,
  });
  await expect(
    resolveSourceForAiTools('u1', 'document', doc._id.toString(), true),
  ).rejects.toBeInstanceOf(EmptySourceContentError);
});

test("resolveSourceForAiTools throws DocumentNotFoundError for another user's document", async () => {
  const doc = await Document.create({
    ownerId: 'someone-else',
    workspaceId: 'ws1',
    title: 'D',
    originalFileName: 'f.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 10,
    storageKey: 'k',
    status: 'completed',
    chunkCount: 1,
  });
  await expect(
    resolveSourceForAiTools('u1', 'document', doc._id.toString(), true),
  ).rejects.toBeInstanceOf(DocumentNotFoundError);
});

test('resolveSourceForAiTools skips the empty-content check when requireContent is false', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: '',
  });
  const result = await resolveSourceForAiTools('u1', 'note', note._id.toString(), false);
  expect(result.content).toBe('');
});

test('callAiTool posts to the AI service with the internal secret and returns parsed JSON', async () => {
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

  const result = await callAiTool(
    'summarize',
    { foo: 'bar' },
    { aiServiceUrl: 'http://ai', internalServiceSecret: 'secret', fetchImpl },
  );

  expect(result).toEqual({ ok: true });
  expect(fetchImpl).toHaveBeenCalledWith(
    'http://ai/internal/summarize',
    expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ 'X-Internal-Secret': 'secret' }),
      body: JSON.stringify({ foo: 'bar' }),
    }),
  );
});

test('callAiTool throws ChatServiceUnavailableError on a non-2xx response', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(new Response('', { status: 502 }));

  await expect(
    callAiTool(
      'summarize',
      {},
      { aiServiceUrl: 'http://ai', internalServiceSecret: 's', fetchImpl },
    ),
  ).rejects.toBeInstanceOf(ChatServiceUnavailableError);
});

test('callAiTool throws ChatServiceUnavailableError when fetch itself rejects', async () => {
  const fetchImpl = vi.fn().mockRejectedValue(new Error('network down'));

  await expect(
    callAiTool(
      'summarize',
      {},
      { aiServiceUrl: 'http://ai', internalServiceSecret: 's', fetchImpl },
    ),
  ).rejects.toBeInstanceOf(ChatServiceUnavailableError);
});

test('generateSummary calls the AI service with the resolved source and returns its content', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ content: 'a summary' }), { status: 200 }));

  const result = await generateSummary('u1', 'note', note._id.toString(), {
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });

  expect(result).toEqual({ content: 'a summary' });
  const body = JSON.parse(fetchImpl.mock.calls[0][1].body as string);
  expect(body).toEqual({
    source_type: 'note',
    owner_id: 'u1',
    workspace_id: 'ws1',
    source_id: note._id.toString(),
    content: 'hello',
  });
});

test('generateSummary throws EmptySourceContentError for a blank note without calling the AI service', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: '',
  });
  const fetchImpl = vi.fn();

  await expect(
    generateSummary('u1', 'note', note._id.toString(), {
      aiServiceUrl: 'http://ai',
      internalServiceSecret: 's',
      fetchImpl,
    }),
  ).rejects.toBeInstanceOf(EmptySourceContentError);
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('createSummary persists a summary for a source the caller owns', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });

  const saved = await createSummary('u1', 'note', note._id.toString(), 'the summary');

  expect(saved).toMatchObject({
    sourceType: 'note',
    sourceId: note._id.toString(),
    content: 'the summary',
  });
});

test('createSummary throws NoteNotFoundError for a source the caller does not own', async () => {
  const note = await Note.create({
    ownerId: 'someone-else',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });

  await expect(
    createSummary('u1', 'note', note._id.toString(), 'the summary'),
  ).rejects.toBeInstanceOf(NoteNotFoundError);
});

test("listSummaries returns only the caller's summaries for that source, newest first", async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const first = await createSummary('u1', 'note', note._id.toString(), 'first');
  const second = await createSummary('u1', 'note', note._id.toString(), 'second');

  const items = await listSummaries('u1', 'note', note._id.toString());

  expect(items.map((s) => s.id)).toEqual([second.id, first.id]);
});

test('deleteSummary removes a record the caller owns', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const saved = await createSummary('u1', 'note', note._id.toString(), 'the summary');

  await deleteSummary('u1', saved.id);

  expect(await listSummaries('u1', 'note', note._id.toString())).toEqual([]);
});

test("deleteSummary throws AiToolRecordNotFoundError for another user's record", async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const saved = await createSummary('u1', 'note', note._id.toString(), 'the summary');

  await expect(deleteSummary('other-user', saved.id)).rejects.toBeInstanceOf(
    AiToolRecordNotFoundError,
  );
});
