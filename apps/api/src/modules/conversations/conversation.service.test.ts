import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  createConversation,
  listConversations,
  getConversation,
  deleteConversation,
  askQuestion,
  ConversationNotFoundError,
  InvalidSourceScopeError,
  ChatServiceUnavailableError,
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
  await expect(createConversation('other-user', { workspaceId: ws.id })).rejects.toBeInstanceOf(
    WorkspaceNotFoundError,
  );
});

test('createConversation accepts selected_sources scope when every source is owned by the caller', async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: ws.id,
    title: 'N',
    content: {},
    plainText: '',
  });
  const conv = await createConversation('u1', {
    workspaceId: ws.id,
    scope: { type: 'selected_sources', sourceIds: [note._id.toString()] },
  });
  expect(conv.scope).toEqual({ type: 'selected_sources', sourceIds: [note._id.toString()] });
});

test('createConversation rejects selected_sources scope naming a source the caller does not own', async () => {
  const note = await Note.create({
    ownerId: 'someone-else',
    workspaceId: ws.id,
    title: 'N',
    content: {},
    plainText: '',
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

// Review finding (Important #2): new Date('garbage') is Invalid Date, and
// Mongoose throws a CastError on that filter value instead of matching
// nothing — every other module's own cursor pagination (listNotes,
// listWorkspaces, listDocuments) already guards against this and returns
// an empty page instead.
test('listConversations treats an unparseable cursor as the end of the list', async () => {
  await createConversation('u1', { workspaceId: ws.id });

  const { items, nextCursor } = await listConversations('u1', {
    workspaceId: ws.id,
    limit: 20,
    cursor: 'not-a-real-cursor',
  });

  expect(items).toEqual([]);
  expect(nextCursor).toBeNull();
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
  await Message.create({
    conversationId: conv.id,
    ownerId: 'u1',
    role: 'assistant',
    content: 'second',
  });

  const { messages } = await getConversation('u1', conv.id);

  expect(messages.map((m) => m.content)).toEqual(['first', 'second']);
});

test('getConversation caps messages at the 50 most recent', async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  for (let i = 0; i < 55; i++) {
    await Message.create({
      conversationId: conv.id,
      ownerId: 'u1',
      role: 'user',
      content: `m${i}`,
    });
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

let deps: {
  aiServiceUrl: string;
  internalServiceSecret: string;
  fetchImpl: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  deps = {
    aiServiceUrl: 'http://127.0.0.1:1',
    internalServiceSecret: 'test-internal-secret',
    fetchImpl: vi.fn(),
  };
});

test("askQuestion throws ConversationNotFoundError for another user's conversation", async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  await expect(askQuestion('other-user', conv.id, { content: 'hi' }, deps)).rejects.toBeInstanceOf(
    ConversationNotFoundError,
  );
});

test("askQuestion saves the user and assistant messages and bumps the conversation's updatedAt", async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  deps.fetchImpl.mockResolvedValue(
    new Response(
      JSON.stringify({
        answer: 'The answer',
        citations: [
          {
            source_type: 'note',
            source_id: 's1',
            chunk_id: 's1:0',
            title: 'T',
            page_number: null,
            content: 'excerpt',
          },
        ],
      }),
      { status: 200 },
    ),
  );
  const before = (await Conversation.findById(conv.id))!.updatedAt;

  const result = await askQuestion('u1', conv.id, { content: 'What is X?' }, deps);

  expect(result.userMessage).toMatchObject({ role: 'user', content: 'What is X?' });
  expect(result.assistantMessage).toMatchObject({
    role: 'assistant',
    content: 'The answer',
    sources: [
      {
        sourceType: 'note',
        sourceId: 's1',
        chunkId: 's1:0',
        title: 'T',
        pageNumber: null,
        excerpt: 'excerpt',
      },
    ],
  });
  const after = (await Conversation.findById(conv.id))!.updatedAt;
  expect(after.getTime()).toBeGreaterThan(before.getTime());
});

test('askQuestion persists nothing when the AI service call fails', async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  deps.fetchImpl.mockResolvedValue(new Response('', { status: 502 }));

  await expect(askQuestion('u1', conv.id, { content: 'hi' }, deps)).rejects.toBeInstanceOf(
    ChatServiceUnavailableError,
  );
  expect(await Message.countDocuments({ conversationId: conv.id })).toBe(0);
});

// Plan-defect fix (surfaced by the route test against a genuinely
// unreachable AI service): a non-2xx *response* is only one way the AI
// service call can fail — a connection-level failure makes fetch itself
// reject, not resolve with a bad status, and that must map to the same
// ChatServiceUnavailableError, not propagate as a raw, uncategorized error.
test('askQuestion treats a network-level fetch failure as ChatServiceUnavailableError', async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  deps.fetchImpl.mockRejectedValue(new TypeError('fetch failed'));

  await expect(askQuestion('u1', conv.id, { content: 'hi' }, deps)).rejects.toBeInstanceOf(
    ChatServiceUnavailableError,
  );
  expect(await Message.countDocuments({ conversationId: conv.id })).toBe(0);
});

// Review finding (Critical #1): an empty `answer` string is a usable-looking
// 200 response, but Message's `content` field is required — without a
// pre-write check, the user message got inserted first, then the
// assistant-message insert failed validation, leaving the question
// persisted with no answer (and unmapped as a raw 500 on top of that).
test('askQuestion persists nothing when the AI response has an empty answer', async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  deps.fetchImpl.mockResolvedValue(
    new Response(JSON.stringify({ answer: '', citations: [] }), { status: 200 }),
  );

  await expect(askQuestion('u1', conv.id, { content: 'hi' }, deps)).rejects.toBeInstanceOf(
    ChatServiceUnavailableError,
  );
  expect(await Message.countDocuments({ conversationId: conv.id })).toBe(0);
});

// Review finding (Critical #1, same root cause): a 200 response whose body
// isn't valid JSON must fail the same way, not reject uncaught out of
// response.json() straight into an unmapped 500.
test('askQuestion maps a non-JSON AI response body to ChatServiceUnavailableError', async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  deps.fetchImpl.mockResolvedValue(new Response('not json', { status: 200 }));

  await expect(askQuestion('u1', conv.id, { content: 'hi' }, deps)).rejects.toBeInstanceOf(
    ChatServiceUnavailableError,
  );
  expect(await Message.countDocuments({ conversationId: conv.id })).toBe(0);
});

// Review finding (Critical #1): a blank citation title/content is a
// cosmetic data issue on the *cited source* (e.g. a note PATCHed to
// title: ''), not a reason to fail the whole exchange - it must be
// normalized with a fallback instead of tripping Message's required-field
// validation after the user message is already written.
test('askQuestion normalizes a blank citation title and content instead of failing the exchange', async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  deps.fetchImpl.mockResolvedValue(
    new Response(
      JSON.stringify({
        answer: 'answer text',
        citations: [
          {
            source_type: 'note',
            source_id: 's1',
            chunk_id: 's1:0',
            title: '',
            page_number: null,
            content: '',
          },
        ],
      }),
      { status: 200 },
    ),
  );

  const result = await askQuestion('u1', conv.id, { content: 'hi' }, deps);

  expect(result.assistantMessage.sources[0].title).not.toBe('');
  expect(result.assistantMessage.sources[0].excerpt).not.toBe('');
  expect(await Message.countDocuments({ conversationId: conv.id })).toBe(2);
});

test('askQuestion sends only the 10 most recent prior messages as history', async () => {
  const conv = await createConversation('u1', { workspaceId: ws.id });
  for (let i = 0; i < 11; i++) {
    await Message.create({
      conversationId: conv.id,
      ownerId: 'u1',
      role: 'user',
      content: `m${i}`,
    });
  }
  deps.fetchImpl.mockResolvedValue(
    new Response(JSON.stringify({ answer: 'a', citations: [] }), { status: 200 }),
  );

  await askQuestion('u1', conv.id, { content: 'new' }, deps);

  const body = JSON.parse(deps.fetchImpl.mock.calls[0][1].body as string);
  expect(body.history).toHaveLength(10);
  expect(body.history[0].content).toBe('m1');
  expect(body.history[9].content).toBe('m10');
});

test("askQuestion forwards the conversation's own stored scope to the AI service", async () => {
  const note = await Note.create({
    ownerId: 'u1',
    workspaceId: ws.id,
    title: 'N',
    content: {},
    plainText: '',
  });
  const conv = await createConversation('u1', {
    workspaceId: ws.id,
    scope: { type: 'selected_sources', sourceIds: [note._id.toString()] },
  });
  deps.fetchImpl.mockResolvedValue(
    new Response(JSON.stringify({ answer: 'a', citations: [] }), { status: 200 }),
  );

  await askQuestion('u1', conv.id, { content: 'hi' }, deps);

  const body = JSON.parse(deps.fetchImpl.mock.calls[0][1].body as string);
  expect(body.scope).toEqual({ type: 'selected_sources', source_ids: [note._id.toString()] });
  expect(body.owner_id).toBe('u1');
  expect(body.workspace_id).toBe(ws.id);
});
