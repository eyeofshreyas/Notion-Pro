import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  resolveSourceForAiTools,
  callAiTool,
  generateSummary,
  createSummary,
  listSummaries,
  deleteSummary,
  generateFlashcards,
  createFlashcardSet,
  listFlashcardSets,
  deleteFlashcardSet,
  generateQuiz,
  createQuiz,
  listQuizzes,
  deleteQuiz,
  generateConcepts,
  createConceptList,
  listConceptLists,
  deleteConceptList,
  EmptySourceContentError,
  ChatServiceUnavailableError,
  AiToolRecordNotFoundError,
} from './ai-tools.service';
import { Note } from '../notes/note.model';
import { Document } from '../documents/document.model';
import { NoteNotFoundError } from '../notes/note.service';
import { DocumentNotFoundError } from '../documents/document.service';
import { Summary } from './summary.model';
import { FlashcardSet } from './flashcardSet.model';
import { Quiz } from './quiz.model';
import { ConceptList } from './conceptList.model';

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
  await FlashcardSet.deleteMany({});
  await Quiz.deleteMany({});
  await ConceptList.deleteMany({});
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

test('callAiTool throws ChatServiceUnavailableError on a 200 with a non-JSON body', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(new Response('not json', { status: 200 }));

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

test('generateFlashcards calls the AI service with the resolved source and returns its cards', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ cards: [{ front: 'Q', back: 'A' }] }), { status: 200 }),
    );

  const result = await generateFlashcards('u1', 'note', note._id.toString(), {
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });

  expect(result).toEqual({ cards: [{ front: 'Q', back: 'A' }] });
  const body = JSON.parse(fetchImpl.mock.calls[0][1].body as string);
  expect(body).toEqual({
    source_type: 'note',
    owner_id: 'u1',
    workspace_id: 'ws1',
    source_id: note._id.toString(),
    content: 'hello',
  });
});

test('generateFlashcards throws EmptySourceContentError for a blank note without calling the AI service', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: '',
  });
  const fetchImpl = vi.fn();

  await expect(
    generateFlashcards('u1', 'note', note._id.toString(), {
      aiServiceUrl: 'http://ai',
      internalServiceSecret: 's',
      fetchImpl,
    }),
  ).rejects.toBeInstanceOf(EmptySourceContentError);
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('createFlashcardSet persists a flashcard set for a source the caller owns', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });

  const saved = await createFlashcardSet('u1', 'note', note._id.toString(), [
    { front: 'Q', back: 'A' },
  ]);

  expect(saved).toMatchObject({
    sourceType: 'note',
    sourceId: note._id.toString(),
    cards: [{ front: 'Q', back: 'A' }],
  });
});

test('createFlashcardSet throws NoteNotFoundError for a source the caller does not own', async () => {
  const note = await Note.create({
    ownerId: 'someone-else',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });

  await expect(
    createFlashcardSet('u1', 'note', note._id.toString(), [{ front: 'Q', back: 'A' }]),
  ).rejects.toBeInstanceOf(NoteNotFoundError);
});

test("listFlashcardSets returns only the caller's flashcard sets for that source, newest first", async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const first = await createFlashcardSet('u1', 'note', note._id.toString(), [
    { front: 'Q1', back: 'A1' },
  ]);
  const second = await createFlashcardSet('u1', 'note', note._id.toString(), [
    { front: 'Q2', back: 'A2' },
  ]);

  const items = await listFlashcardSets('u1', 'note', note._id.toString());

  expect(items.map((s) => s.id)).toEqual([second.id, first.id]);
});

test('deleteFlashcardSet removes a record the caller owns', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const saved = await createFlashcardSet('u1', 'note', note._id.toString(), [
    { front: 'Q', back: 'A' },
  ]);

  await deleteFlashcardSet('u1', saved.id);

  expect(await listFlashcardSets('u1', 'note', note._id.toString())).toEqual([]);
});

test("deleteFlashcardSet throws AiToolRecordNotFoundError for another user's record", async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const saved = await createFlashcardSet('u1', 'note', note._id.toString(), [
    { front: 'Q', back: 'A' },
  ]);

  await expect(deleteFlashcardSet('other-user', saved.id)).rejects.toBeInstanceOf(
    AiToolRecordNotFoundError,
  );
});

test('generateQuiz calls the AI service with the resolved source and returns its questions', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const fetchImpl = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ questions: [{ question: 'Q', answer: 'A' }] }), {
      status: 200,
    }),
  );

  const result = await generateQuiz('u1', 'note', note._id.toString(), {
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });

  expect(result).toEqual({ questions: [{ question: 'Q', answer: 'A' }] });
  const body = JSON.parse(fetchImpl.mock.calls[0][1].body as string);
  expect(body).toEqual({
    source_type: 'note',
    owner_id: 'u1',
    workspace_id: 'ws1',
    source_id: note._id.toString(),
    content: 'hello',
  });
});

test('generateQuiz throws EmptySourceContentError for a blank note without calling the AI service', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: '',
  });
  const fetchImpl = vi.fn();

  await expect(
    generateQuiz('u1', 'note', note._id.toString(), {
      aiServiceUrl: 'http://ai',
      internalServiceSecret: 's',
      fetchImpl,
    }),
  ).rejects.toBeInstanceOf(EmptySourceContentError);
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('createQuiz persists a quiz for a source the caller owns', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });

  const saved = await createQuiz('u1', 'note', note._id.toString(), [
    { question: 'Q', answer: 'A' },
  ]);

  expect(saved).toMatchObject({
    sourceType: 'note',
    sourceId: note._id.toString(),
    questions: [{ question: 'Q', answer: 'A' }],
  });
});

test('createQuiz throws NoteNotFoundError for a source the caller does not own', async () => {
  const note = await Note.create({
    ownerId: 'someone-else',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });

  await expect(
    createQuiz('u1', 'note', note._id.toString(), [{ question: 'Q', answer: 'A' }]),
  ).rejects.toBeInstanceOf(NoteNotFoundError);
});

test("listQuizzes returns only the caller's quizzes for that source, newest first", async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const first = await createQuiz('u1', 'note', note._id.toString(), [
    { question: 'Q1', answer: 'A1' },
  ]);
  const second = await createQuiz('u1', 'note', note._id.toString(), [
    { question: 'Q2', answer: 'A2' },
  ]);

  const items = await listQuizzes('u1', 'note', note._id.toString());

  expect(items.map((s) => s.id)).toEqual([second.id, first.id]);
});

test('deleteQuiz removes a record the caller owns', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const saved = await createQuiz('u1', 'note', note._id.toString(), [
    { question: 'Q', answer: 'A' },
  ]);

  await deleteQuiz('u1', saved.id);

  expect(await listQuizzes('u1', 'note', note._id.toString())).toEqual([]);
});

test("deleteQuiz throws AiToolRecordNotFoundError for another user's record", async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const saved = await createQuiz('u1', 'note', note._id.toString(), [
    { question: 'Q', answer: 'A' },
  ]);

  await expect(deleteQuiz('other-user', saved.id)).rejects.toBeInstanceOf(
    AiToolRecordNotFoundError,
  );
});

test('generateConcepts calls the AI service with the resolved source and returns its concepts', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const fetchImpl = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ concepts: [{ term: 'T', explanation: 'E' }] }), {
      status: 200,
    }),
  );

  const result = await generateConcepts('u1', 'note', note._id.toString(), {
    aiServiceUrl: 'http://ai',
    internalServiceSecret: 's',
    fetchImpl,
  });

  expect(result).toEqual({ concepts: [{ term: 'T', explanation: 'E' }] });
  const body = JSON.parse(fetchImpl.mock.calls[0][1].body as string);
  expect(body).toEqual({
    source_type: 'note',
    owner_id: 'u1',
    workspace_id: 'ws1',
    source_id: note._id.toString(),
    content: 'hello',
  });
});

test('generateConcepts throws EmptySourceContentError for a blank note without calling the AI service', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: '',
  });
  const fetchImpl = vi.fn();

  await expect(
    generateConcepts('u1', 'note', note._id.toString(), {
      aiServiceUrl: 'http://ai',
      internalServiceSecret: 's',
      fetchImpl,
    }),
  ).rejects.toBeInstanceOf(EmptySourceContentError);
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('createConceptList persists a concept list for a source the caller owns', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });

  const saved = await createConceptList('u1', 'note', note._id.toString(), [
    { term: 'T', explanation: 'E' },
  ]);

  expect(saved).toMatchObject({
    sourceType: 'note',
    sourceId: note._id.toString(),
    concepts: [{ term: 'T', explanation: 'E' }],
  });
});

test('createConceptList throws NoteNotFoundError for a source the caller does not own', async () => {
  const note = await Note.create({
    ownerId: 'someone-else',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });

  await expect(
    createConceptList('u1', 'note', note._id.toString(), [{ term: 'T', explanation: 'E' }]),
  ).rejects.toBeInstanceOf(NoteNotFoundError);
});

test("listConceptLists returns only the caller's concept lists for that source, newest first", async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const first = await createConceptList('u1', 'note', note._id.toString(), [
    { term: 'T1', explanation: 'E1' },
  ]);
  const second = await createConceptList('u1', 'note', note._id.toString(), [
    { term: 'T2', explanation: 'E2' },
  ]);

  const items = await listConceptLists('u1', 'note', note._id.toString());

  expect(items.map((s) => s.id)).toEqual([second.id, first.id]);
});

test('deleteConceptList removes a record the caller owns', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const saved = await createConceptList('u1', 'note', note._id.toString(), [
    { term: 'T', explanation: 'E' },
  ]);

  await deleteConceptList('u1', saved.id);

  expect(await listConceptLists('u1', 'note', note._id.toString())).toEqual([]);
});

test("deleteConceptList throws AiToolRecordNotFoundError for another user's record", async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    title: 'N',
    content: {},
    plainText: 'hello',
  });
  const saved = await createConceptList('u1', 'note', note._id.toString(), [
    { term: 'T', explanation: 'E' },
  ]);

  await expect(deleteConceptList('other-user', saved.id)).rejects.toBeInstanceOf(
    AiToolRecordNotFoundError,
  );
});
