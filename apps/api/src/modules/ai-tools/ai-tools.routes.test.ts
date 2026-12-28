import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { buildAuthRouter } from '../auth/auth.routes.js';
import { buildWorkspaceRouter } from '../workspaces/workspace.routes.js';
import { noteRouter } from '../notes/note.routes.js';
import { buildAiToolsRouter } from './ai-tools.routes.js';
import { User } from '../auth/user.model.js';
import { Session } from '../auth/session.model.js';
import { Workspace } from '../workspaces/workspace.model.js';
import { Note } from '../notes/note.model.js';
import { Summary } from './summary.model.js';
import { FlashcardSet } from './flashcardSet.model.js';
import { Quiz } from './quiz.model.js';
import { ConceptList } from './conceptList.model.js';

let mongod: MongoMemoryServer;
let ipCounter = 0;

function buildApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.headers['x-forwarded-for'] = `10.0.10.${++ipCounter}`;
    next();
  });
  app.use('/api/v1/auth', buildAuthRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }));
  app.use(
    '/api/v1/workspaces',
    buildWorkspaceRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }),
  );
  app.use('/api/v1/notes', noteRouter);
  app.use(
    '/api/v1/ai',
    buildAiToolsRouter({
      AI_SERVICE_URL: 'http://127.0.0.1:1',
      INTERNAL_SERVICE_SECRET: 'test-internal-secret',
    }),
  );
  return app;
}

async function registerAndLogin(app: express.Express, email: string): Promise<string> {
  await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Test User', email, password: 's3cret-password' })
    .expect(201);
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: 's3cret-password' })
    .expect(200);
  return res.body.data.accessToken;
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

afterEach(async () => {
  await Summary.deleteMany({});
  await FlashcardSet.deleteMany({});
  await Quiz.deleteMany({});
  await ConceptList.deleteMany({});
  await Note.deleteMany({});
  await Workspace.deleteMany({});
  await User.deleteMany({});
  await Session.deleteMany({});
});

test('an invalid :sourceType is rejected with 400', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'a@example.com');

  const res = await request(app)
    .get('/api/v1/ai/bogus/someid/summaries')
    .set('Authorization', `Bearer ${token}`);

  expect(res.status).toBe(400);
});

test('generate returns 502 and persists nothing when the AI service is unreachable', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'a@example.com');
  const wsRes = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' });
  const noteRes = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({
      workspaceId: wsRes.body.data.id,
      title: 'N',
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }],
      },
    });

  const res = await request(app)
    .post(`/api/v1/ai/notes/${noteRes.body.data.id}/summaries/generate`)
    .set('Authorization', `Bearer ${token}`);

  expect(res.status).toBe(502);
  expect(res.body.error.code).toBe('AI_SERVICE_UNAVAILABLE');
  expect(await Summary.countDocuments({})).toBe(0);
});

test('accept persists a summary, list returns it, and another user gets 404 on both', async () => {
  const app = buildApp();
  const tokenA = await registerAndLogin(app, 'a@example.com');
  const tokenB = await registerAndLogin(app, 'b@example.com');
  const wsRes = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ name: 'WS' });
  const noteRes = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ workspaceId: wsRes.body.data.id, title: 'N' });
  const noteId = noteRes.body.data.id;

  const acceptRes = await request(app)
    .post(`/api/v1/ai/notes/${noteId}/summaries`)
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ content: 'the summary' });
  expect(acceptRes.status).toBe(201);

  const listRes = await request(app)
    .get(`/api/v1/ai/notes/${noteId}/summaries`)
    .set('Authorization', `Bearer ${tokenA}`);
  expect(listRes.body.data).toHaveLength(1);

  const otherListRes = await request(app)
    .get(`/api/v1/ai/notes/${noteId}/summaries`)
    .set('Authorization', `Bearer ${tokenB}`);
  expect(otherListRes.status).toBe(404);

  const deleteRes = await request(app)
    .delete(`/api/v1/ai/summaries/${acceptRes.body.data.id}`)
    .set('Authorization', `Bearer ${tokenB}`);
  expect(deleteRes.status).toBe(404);
});

test('flashcard-sets generate returns 502 and persists nothing when the AI service is unreachable', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'a@example.com');
  const wsRes = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' });
  const noteRes = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({
      workspaceId: wsRes.body.data.id,
      title: 'N',
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }],
      },
    });

  const res = await request(app)
    .post(`/api/v1/ai/notes/${noteRes.body.data.id}/flashcard-sets/generate`)
    .set('Authorization', `Bearer ${token}`);

  expect(res.status).toBe(502);
  expect(res.body.error.code).toBe('AI_SERVICE_UNAVAILABLE');
  expect(await FlashcardSet.countDocuments({})).toBe(0);
});

test('flashcard-sets accept persists a set, list returns it, and another user gets 404 on both', async () => {
  const app = buildApp();
  const tokenA = await registerAndLogin(app, 'a@example.com');
  const tokenB = await registerAndLogin(app, 'b@example.com');
  const wsRes = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ name: 'WS' });
  const noteRes = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ workspaceId: wsRes.body.data.id, title: 'N' });
  const noteId = noteRes.body.data.id;

  const acceptRes = await request(app)
    .post(`/api/v1/ai/notes/${noteId}/flashcard-sets`)
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ cards: [{ front: 'Q', back: 'A' }] });
  expect(acceptRes.status).toBe(201);

  const listRes = await request(app)
    .get(`/api/v1/ai/notes/${noteId}/flashcard-sets`)
    .set('Authorization', `Bearer ${tokenA}`);
  expect(listRes.body.data).toHaveLength(1);

  const otherListRes = await request(app)
    .get(`/api/v1/ai/notes/${noteId}/flashcard-sets`)
    .set('Authorization', `Bearer ${tokenB}`);
  expect(otherListRes.status).toBe(404);

  const deleteRes = await request(app)
    .delete(`/api/v1/ai/flashcard-sets/${acceptRes.body.data.id}`)
    .set('Authorization', `Bearer ${tokenB}`);
  expect(deleteRes.status).toBe(404);
});

test('quizzes generate returns 502 and persists nothing when the AI service is unreachable', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'a@example.com');
  const wsRes = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' });
  const noteRes = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({
      workspaceId: wsRes.body.data.id,
      title: 'N',
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }],
      },
    });

  const res = await request(app)
    .post(`/api/v1/ai/notes/${noteRes.body.data.id}/quizzes/generate`)
    .set('Authorization', `Bearer ${token}`);

  expect(res.status).toBe(502);
  expect(res.body.error.code).toBe('AI_SERVICE_UNAVAILABLE');
  expect(await Quiz.countDocuments({})).toBe(0);
});

test('quizzes accept persists a quiz, list returns it, and another user gets 404 on both', async () => {
  const app = buildApp();
  const tokenA = await registerAndLogin(app, 'a@example.com');
  const tokenB = await registerAndLogin(app, 'b@example.com');
  const wsRes = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ name: 'WS' });
  const noteRes = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ workspaceId: wsRes.body.data.id, title: 'N' });
  const noteId = noteRes.body.data.id;

  const acceptRes = await request(app)
    .post(`/api/v1/ai/notes/${noteId}/quizzes`)
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ questions: [{ question: 'Q', answer: 'A' }] });
  expect(acceptRes.status).toBe(201);

  const listRes = await request(app)
    .get(`/api/v1/ai/notes/${noteId}/quizzes`)
    .set('Authorization', `Bearer ${tokenA}`);
  expect(listRes.body.data).toHaveLength(1);

  const otherListRes = await request(app)
    .get(`/api/v1/ai/notes/${noteId}/quizzes`)
    .set('Authorization', `Bearer ${tokenB}`);
  expect(otherListRes.status).toBe(404);

  const deleteRes = await request(app)
    .delete(`/api/v1/ai/quizzes/${acceptRes.body.data.id}`)
    .set('Authorization', `Bearer ${tokenB}`);
  expect(deleteRes.status).toBe(404);
});

test('concept-lists generate returns 502 and persists nothing when the AI service is unreachable', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'a@example.com');
  const wsRes = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' });
  const noteRes = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({
      workspaceId: wsRes.body.data.id,
      title: 'N',
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }],
      },
    });

  const res = await request(app)
    .post(`/api/v1/ai/notes/${noteRes.body.data.id}/concept-lists/generate`)
    .set('Authorization', `Bearer ${token}`);

  expect(res.status).toBe(502);
  expect(res.body.error.code).toBe('AI_SERVICE_UNAVAILABLE');
  expect(await ConceptList.countDocuments({})).toBe(0);
});

test('concept-lists accept persists a list, list returns it, and another user gets 404 on both', async () => {
  const app = buildApp();
  const tokenA = await registerAndLogin(app, 'a@example.com');
  const tokenB = await registerAndLogin(app, 'b@example.com');
  const wsRes = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ name: 'WS' });
  const noteRes = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ workspaceId: wsRes.body.data.id, title: 'N' });
  const noteId = noteRes.body.data.id;

  const acceptRes = await request(app)
    .post(`/api/v1/ai/notes/${noteId}/concept-lists`)
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ concepts: [{ term: 'T', explanation: 'E' }] });
  expect(acceptRes.status).toBe(201);

  const listRes = await request(app)
    .get(`/api/v1/ai/notes/${noteId}/concept-lists`)
    .set('Authorization', `Bearer ${tokenA}`);
  expect(listRes.body.data).toHaveLength(1);

  const otherListRes = await request(app)
    .get(`/api/v1/ai/notes/${noteId}/concept-lists`)
    .set('Authorization', `Bearer ${tokenB}`);
  expect(otherListRes.status).toBe(404);

  const deleteRes = await request(app)
    .delete(`/api/v1/ai/concept-lists/${acceptRes.body.data.id}`)
    .set('Authorization', `Bearer ${tokenB}`);
  expect(deleteRes.status).toBe(404);
});
