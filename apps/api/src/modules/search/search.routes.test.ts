import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request, { type Test } from 'supertest';
import { buildAuthRouter } from '../auth/auth.routes.js';
import { buildWorkspaceRouter } from '../workspaces/workspace.routes.js';
import { buildSearchRouter } from './search.routes.js';
import { User } from '../auth/user.model.js';
import { Session } from '../auth/session.model.js';
import { Workspace } from '../workspaces/workspace.model.js';
import { Note } from '../notes/note.model.js';
import { Document } from '../documents/document.model.js';

let mongod: MongoMemoryServer;
let ipCounter = 0;

function buildApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.headers['x-forwarded-for'] = `10.0.6.${++ipCounter}`;
    next();
  });
  app.use('/api/v1/auth', buildAuthRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }));
  app.use(
    '/api/v1/workspaces',
    buildWorkspaceRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }),
  );
  app.use(
    '/api/v1/search',
    buildSearchRouter({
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
  await User.deleteMany({});
  await Session.deleteMany({});
  await Workspace.deleteMany({});
  await Note.deleteMany({});
  await Document.deleteMany({});
});

let app: express.Express;
let token: string;
let workspaceId: string;

beforeEach(async () => {
  app = buildApp();
  token = await registerAndLogin(app, `search-${Date.now()}-${Math.random()}@example.com`);
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);
  workspaceId = ws.body.data.id;
});

function authed(req: Test): Test {
  return req.set('Authorization', `Bearer ${token}`);
}

test('POST /api/v1/search requires auth', async () => {
  const res = await request(app).post('/api/v1/search').send({ workspaceId: 'w1', query: 'q' });
  expect(res.status).toBe(401);
});

test('POST /api/v1/search rejects a missing query', async () => {
  const res = await authed(request(app).post('/api/v1/search')).send({ workspaceId });
  expect(res.status).toBe(400);
});

test('POST /api/v1/search returns 200 with a results array for a valid request', async () => {
  const res = await authed(request(app).post('/api/v1/search')).send({ workspaceId, query: 'q' });
  expect(res.status).toBe(200);
  expect(res.body.data).toEqual([]);
});

test('POST /api/v1/search for a workspace the caller does not own returns 404', async () => {
  const res = await authed(request(app).post('/api/v1/search')).send({
    workspaceId: new mongoose.Types.ObjectId().toString(),
    query: 'q',
  });
  expect(res.status).toBe(404);
  expect(res.body.error.code).toBe('WORKSPACE_NOT_FOUND');
});

test('POST /api/v1/search rejects a crafted operator-object field', async () => {
  const res = await authed(request(app).post('/api/v1/search')).send({
    workspaceId,
    query: { $gt: '' },
  });
  expect(res.status).toBe(400);
});
