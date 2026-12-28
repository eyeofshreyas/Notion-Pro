import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { buildAuthRouter } from '../auth/auth.routes.js';
import { buildWorkspaceRouter } from './workspace.routes.js';
import { noteRouter } from '../notes/note.routes.js';
import { User } from '../auth/user.model.js';
import { Session } from '../auth/session.model.js';
import { Workspace } from './workspace.model.js';
import { Note } from '../notes/note.model.js';

let mongod: MongoMemoryServer;
let ipCounter = 0;

function buildApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.headers['x-forwarded-for'] = `10.0.1.${++ipCounter}`;
    next();
  });
  app.use('/api/v1/auth', buildAuthRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }));
  app.use(
    '/api/v1/workspaces',
    buildWorkspaceRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }),
  );
  app.use('/api/v1/notes', noteRouter);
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
});

test('workspace endpoints require authentication', async () => {
  const app = buildApp();
  await request(app).get('/api/v1/workspaces').expect(401);
});

test('creates and fetches a workspace for the authenticated user', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'owner@example.com');

  const created = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'My workspace' })
    .expect(201);

  expect(created.body.data.name).toBe('My workspace');

  const fetched = await request(app)
    .get(`/api/v1/workspaces/${created.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  expect(fetched.body.data.id).toBe(created.body.data.id);
});

test('user B gets 404 fetching user A workspace by ID', async () => {
  const app = buildApp();
  const tokenA = await registerAndLogin(app, 'a@example.com');
  const tokenB = await registerAndLogin(app, 'b@example.com');

  const created = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ name: "A's workspace" })
    .expect(201);

  await request(app)
    .get(`/api/v1/workspaces/${created.body.data.id}`)
    .set('Authorization', `Bearer ${tokenB}`)
    .expect(404);
});

test('user B gets 404 updating user A workspace', async () => {
  const app = buildApp();
  const tokenA = await registerAndLogin(app, 'a2@example.com');
  const tokenB = await registerAndLogin(app, 'b2@example.com');

  const created = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ name: "A's workspace" })
    .expect(201);

  await request(app)
    .patch(`/api/v1/workspaces/${created.body.data.id}`)
    .set('Authorization', `Bearer ${tokenB}`)
    .send({ name: 'hijacked' })
    .expect(404);
});

test('user B gets 404 deleting user A workspace, and it still exists for user A', async () => {
  const app = buildApp();
  const tokenA = await registerAndLogin(app, 'a3@example.com');
  const tokenB = await registerAndLogin(app, 'b3@example.com');

  const created = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ name: "A's workspace" })
    .expect(201);

  await request(app)
    .delete(`/api/v1/workspaces/${created.body.data.id}`)
    .set('Authorization', `Bearer ${tokenB}`)
    .expect(404);

  await request(app)
    .get(`/api/v1/workspaces/${created.body.data.id}`)
    .set('Authorization', `Bearer ${tokenA}`)
    .expect(200);
});

test('a nonexistent workspace id returns 404, not 500', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'owner2@example.com');
  await request(app)
    .get(`/api/v1/workspaces/${new mongoose.Types.ObjectId().toString()}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(404);
});

test('a malformed workspace id returns 404, not 500', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'owner3@example.com');
  await request(app)
    .get('/api/v1/workspaces/not-a-valid-id')
    .set('Authorization', `Bearer ${token}`)
    .expect(404);
});

test('deleting a workspace that still has notes in it returns 409, not a silent cascade', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'owner4@example.com');

  const workspace = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'Has pages' })
    .expect(201);

  await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: workspace.body.data.id, title: 'A page' })
    .expect(201);

  const res = await request(app)
    .delete(`/api/v1/workspaces/${workspace.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(409);
  expect(res.body.error.code).toBe('WORKSPACE_NOT_EMPTY');

  // Refused, not cascaded.
  await request(app)
    .get(`/api/v1/workspaces/${workspace.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
});

test('listWorkspaces only returns the authenticated user own workspaces', async () => {
  const app = buildApp();
  const tokenA = await registerAndLogin(app, 'a4@example.com');
  const tokenB = await registerAndLogin(app, 'b4@example.com');

  await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ name: "A's workspace" })
    .expect(201);

  const res = await request(app)
    .get('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenB}`)
    .expect(200);

  expect(res.body.data.items).toHaveLength(0);
});
