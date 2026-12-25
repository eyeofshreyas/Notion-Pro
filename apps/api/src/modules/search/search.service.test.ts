import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { search } from './search.service';
import { Note } from '../notes/note.model';
import { Document } from '../documents/document.model';
import { Workspace, type IWorkspace } from '../workspaces/workspace.model';
import { WorkspaceNotFoundError } from '../workspaces/workspace.service';

let mongod: MongoMemoryServer;
let ws: IWorkspace & { id: string };
let deps: { aiServiceUrl: string; internalServiceSecret: string; fetchImpl: ReturnType<typeof vi.fn> };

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
  deps = {
    aiServiceUrl: 'http://127.0.0.1:1',
    internalServiceSecret: 'test-internal-secret',
    fetchImpl: vi.fn(),
  };
});

afterEach(async () => {
  await Note.deleteMany({});
  await Document.deleteMany({});
  await Workspace.deleteMany({});
});

test('throws WorkspaceNotFoundError for a workspace the caller does not own', async () => {
  await expect(
    search('other-user', { workspaceId: ws.id, query: 'q', limit: 20 }, deps),
  ).rejects.toBeInstanceOf(WorkspaceNotFoundError);
});

test('a keyword-only hit on a note comes back with matchType "keyword" and a null score', async () => {
  await Note.create({
    ownerId: 'u1',
    workspaceId: ws.id,
    title: 'Horizontal Scaling',
    content: {},
    plainText: 'about scaling',
    status: 'active',
  });
  deps.fetchImpl.mockResolvedValue(new Response(JSON.stringify({ results: [] }), { status: 200 }));

  const results = await search('u1', { workspaceId: ws.id, query: 'Horizontal', limit: 20 }, deps);

  expect(results).toEqual([
    expect.objectContaining({ sourceType: 'note', matchType: 'keyword', score: null }),
  ]);
});

test('a semantic-only hit on a document comes back with matchType "semantic" and the chunk excerpt', async () => {
  deps.fetchImpl.mockResolvedValue(
    new Response(
      JSON.stringify({
        results: [
          {
            source_type: 'document',
            source_id: 'd1',
            chunk_id: 'd1:0',
            title: 'Doc',
            page_number: 2,
            content: 'chunk text',
            score: 0.8,
          },
        ],
      }),
      { status: 200 },
    ),
  );

  const results = await search('u1', { workspaceId: ws.id, query: 'anything', limit: 20 }, deps);

  expect(results).toEqual([
    {
      sourceType: 'document',
      sourceId: 'd1',
      title: 'Doc',
      excerpt: expect.stringContaining('chunk text'),
      matchType: 'semantic',
      score: 0.8,
      pageNumber: 2,
    },
  ]);
});

test('a source hit by both paths is merged into one "both" result, keeping the semantic score', async () => {
  await Note.create({
    ownerId: 'u1',
    workspaceId: ws.id,
    title: 'Scaling',
    content: {},
    plainText: 'scaling notes',
    status: 'active',
  });
  const noteId = (await Note.findOne({ ownerId: 'u1' }))!.id;
  deps.fetchImpl.mockResolvedValue(
    new Response(
      JSON.stringify({
        results: [
          {
            source_type: 'note',
            source_id: noteId,
            chunk_id: `${noteId}:0`,
            title: 'Scaling',
            page_number: null,
            content: 'scaling notes',
            score: 0.95,
          },
        ],
      }),
      { status: 200 },
    ),
  );

  const results = await search('u1', { workspaceId: ws.id, query: 'Scaling', limit: 20 }, deps);

  expect(results).toEqual([
    expect.objectContaining({ sourceId: noteId, matchType: 'both', score: 0.95 }),
  ]);
});

test("never returns another owner's notes even when the query matches", async () => {
  await Note.create({
    ownerId: 'someone-else',
    workspaceId: ws.id,
    title: 'Horizontal Scaling',
    content: {},
    plainText: 'x',
    status: 'active',
  });
  deps.fetchImpl.mockResolvedValue(new Response(JSON.stringify({ results: [] }), { status: 200 }));

  const results = await search('u1', { workspaceId: ws.id, query: 'Horizontal', limit: 20 }, deps);

  expect(results).toEqual([]);
});

test("passes the caller's verified ownerId/workspaceId and limit to the AI service, not anything from the raw input", async () => {
  deps.fetchImpl.mockResolvedValue(new Response(JSON.stringify({ results: [] }), { status: 200 }));
  await search('u1', { workspaceId: ws.id, query: 'q', limit: 7 }, deps);
  const [, opts] = deps.fetchImpl.mock.calls[0];
  expect(JSON.parse(opts.body)).toEqual({ query: 'q', owner_id: 'u1', workspace_id: ws.id, limit: 7 });
});

test('a trashed note is excluded from keyword results; an archived note is included', async () => {
  await Note.create({
    ownerId: 'u1',
    workspaceId: ws.id,
    title: 'Scaling Trashed',
    content: {},
    plainText: 'x',
    status: 'trashed',
  });
  await Note.create({
    ownerId: 'u1',
    workspaceId: ws.id,
    title: 'Scaling Archived',
    content: {},
    plainText: 'x',
    status: 'archived',
  });
  deps.fetchImpl.mockResolvedValue(new Response(JSON.stringify({ results: [] }), { status: 200 }));

  const results = await search('u1', { workspaceId: ws.id, query: 'Scaling', limit: 20 }, deps);

  expect(results.map((r) => r.title)).toEqual(['Scaling Archived']);
});

// Regression test for review finding #1: the AI service returns chunk-level
// hits ordered best-score-first, so a multi-chunk source must keep the first
// (highest-scoring) hit, not whichever hit happens to overwrite the map last.
test('a multi-chunk semantic hit keeps the highest-scoring chunk, not the last one received', async () => {
  deps.fetchImpl.mockResolvedValue(
    new Response(
      JSON.stringify({
        results: [
          {
            source_type: 'document',
            source_id: 'd1',
            chunk_id: 'd1:0',
            title: 'Doc',
            page_number: 1,
            content: 'best chunk',
            score: 0.9,
          },
          {
            source_type: 'document',
            source_id: 'd1',
            chunk_id: 'd1:1',
            title: 'Doc',
            page_number: 2,
            content: 'worse chunk',
            score: 0.4,
          },
        ],
      }),
      { status: 200 },
    ),
  );

  const results = await search('u1', { workspaceId: ws.id, query: 'anything', limit: 20 }, deps);

  expect(results).toEqual([
    expect.objectContaining({
      sourceId: 'd1',
      score: 0.9,
      excerpt: expect.stringContaining('best chunk'),
    }),
  ]);
});

// Review finding #2: sourceType is supposed to mean "only that type", not
// "also search the other type's keyword index" — a note must never leak into
// a sourceType: 'document' search's results, even when it matches the query.
test('sourceType "document" excludes note keyword hits even when the note matches', async () => {
  await Note.create({
    ownerId: 'u1',
    workspaceId: ws.id,
    title: 'Horizontal Scaling',
    content: {},
    plainText: 'about scaling',
    status: 'active',
  });
  deps.fetchImpl.mockResolvedValue(new Response(JSON.stringify({ results: [] }), { status: 200 }));

  const results = await search(
    'u1',
    { workspaceId: ws.id, query: 'Horizontal', sourceType: 'document', limit: 20 },
    deps,
  );

  expect(results).toEqual([]);
});

// Review finding #3: a down/unreachable AI service must degrade search to
// keyword-only results, not lose or corrupt the Mongo results — and the
// console.error it logs should be asserted, not left as unasserted stderr
// noise during the test run.
test('a rejected AI-service call degrades to keyword-only results instead of failing the search', async () => {
  await Note.create({
    ownerId: 'u1',
    workspaceId: ws.id,
    title: 'Horizontal Scaling',
    content: {},
    plainText: 'about scaling',
    status: 'active',
  });
  deps.fetchImpl.mockRejectedValue(new Error('boom'));
  const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

  const results = await search('u1', { workspaceId: ws.id, query: 'Horizontal', limit: 20 }, deps);

  expect(results).toEqual([
    expect.objectContaining({ sourceType: 'note', matchType: 'keyword', score: null }),
  ]);
  expect(consoleErrorSpy).toHaveBeenCalledTimes(1);

  consoleErrorSpy.mockRestore();
});
