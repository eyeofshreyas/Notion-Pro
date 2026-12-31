import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { buildAuthRouter } from '../auth/auth.routes.js';
import { buildWorkspaceRouter } from '../workspaces/workspace.routes.js';
import { noteRouter } from './note.routes.js';
import { User } from '../auth/user.model.js';
import { Session } from '../auth/session.model.js';
import { Workspace } from '../workspaces/workspace.model.js';
import { Note } from './note.model.js';

let mongod: MongoMemoryServer;
let ipCounter = 0;

function buildApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.headers['x-forwarded-for'] = `10.0.2.${++ipCounter}`;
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

test('notes endpoints require authentication', async () => {
  const app = buildApp();
  await request(app).get('/api/v1/notes?workspaceId=anything').expect(401);
});

test('creates a note and fetches it back', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'owner@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);

  const created = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: ws.body.data.id, title: 'Mine' })
    .expect(201);

  expect(created.body.data.title).toBe('Mine');
  expect(created.body.data.contentVersion).toBe(1);

  const fetched = await request(app)
    .get(`/api/v1/notes/${created.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  expect(fetched.body.data.id).toBe(created.body.data.id);
});

test("user B gets 404 fetching user A's note by ID", async () => {
  const app = buildApp();
  const tokenA = await registerAndLogin(app, 'a@example.com');
  const tokenB = await registerAndLogin(app, 'b@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ name: 'WS' })
    .expect(201);
  const note = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ workspaceId: ws.body.data.id, title: 'Mine' })
    .expect(201);
  await request(app)
    .get(`/api/v1/notes/${note.body.data.id}`)
    .set('Authorization', `Bearer ${tokenB}`)
    .expect(404);
});

test('creating a note under a nonexistent workspace returns 404', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'nows@example.com');
  await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: new mongoose.Types.ObjectId().toString(), title: 'Orphan' })
    .expect(404);
});

test('creating a note under a parent in a different workspace returns 400', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'c@example.com');
  const wsA = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'A' })
    .expect(201);
  const wsB = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'B' })
    .expect(201);
  const noteInB = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: wsB.body.data.id, title: 'B-note' })
    .expect(201);
  const res = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: wsA.body.data.id, title: 'A-note', parentId: noteInB.body.data.id })
    .expect(400);
  expect(res.body.error.code).toBe('INVALID_PARENT');
});

test('a stale contentVersion on PATCH returns 409', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'd@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);
  const note = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: ws.body.data.id, title: 'T' })
    .expect(201);
  const version = note.body.data.contentVersion;
  await request(app)
    .patch(`/api/v1/notes/${note.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .send({ content: { type: 'doc', content: [] }, contentVersion: version })
    .expect(200);
  const conflict = await request(app)
    .patch(`/api/v1/notes/${note.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .send({ content: { type: 'doc', content: [] }, contentVersion: version })
    .expect(409);
  expect(conflict.body.error.code).toBe('NOTE_CONFLICT');
});

test('PATCH with content but no contentVersion is rejected as a validation error', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'novalid@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);
  const note = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: ws.body.data.id, title: 'T' })
    .expect(201);
  await request(app)
    .patch(`/api/v1/notes/${note.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .send({ content: { type: 'doc', content: [] } })
    .expect(400);
});

test('PATCH can set and clear a note icon', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'icon@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);
  const note = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: ws.body.data.id, title: 'T' })
    .expect(201);

  const withIcon = await request(app)
    .patch(`/api/v1/notes/${note.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .send({ icon: '📚' })
    .expect(200);
  expect(withIcon.body.data.icon).toBe('📚');

  const cleared = await request(app)
    .patch(`/api/v1/notes/${note.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .send({ icon: null })
    .expect(200);
  expect(cleared.body.data.icon).toBeNull();
});

test('PATCH rejects an icon longer than the cap as a validation error', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'longicon@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);
  const note = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: ws.body.data.id, title: 'T' })
    .expect(201);

  await request(app)
    .patch(`/api/v1/notes/${note.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .send({ icon: 'x'.repeat(33) })
    .expect(400);
});

test('PATCH with an empty body is rejected as a validation error', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'empty@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);
  const note = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: ws.body.data.id, title: 'T' })
    .expect(201);
  await request(app)
    .patch(`/api/v1/notes/${note.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .send({})
    .expect(400);
});

test('favorite toggles on each call and persists', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'e@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);
  const note = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: ws.body.data.id, title: 'T' })
    .expect(201);
  const first = await request(app)
    .post(`/api/v1/notes/${note.body.data.id}/favorite`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(first.body.data.isFavorite).toBe(true);
  const second = await request(app)
    .post(`/api/v1/notes/${note.body.data.id}/favorite`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(second.body.data.isFavorite).toBe(false);
});

test('trash, restore, and archive move the note between statuses', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'f@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);
  const note = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: ws.body.data.id, title: 'T' })
    .expect(201);

  const trashed = await request(app)
    .delete(`/api/v1/notes/${note.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(trashed.body.data.status).toBe('trashed');

  const restored = await request(app)
    .post(`/api/v1/notes/${note.body.data.id}/restore`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(restored.body.data.status).toBe('active');

  const archived = await request(app)
    .post(`/api/v1/notes/${note.body.data.id}/archive`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(archived.body.data.status).toBe('archived');
});

test("user B gets 404 trashing user A's note", async () => {
  const app = buildApp();
  const tokenA = await registerAndLogin(app, 'g@example.com');
  const tokenB = await registerAndLogin(app, 'h@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ name: 'WS' })
    .expect(201);
  const note = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ workspaceId: ws.body.data.id, title: 'Mine' })
    .expect(201);
  await request(app)
    .delete(`/api/v1/notes/${note.body.data.id}`)
    .set('Authorization', `Bearer ${tokenB}`)
    .expect(404);
});

test('listNotes scopes to the given workspace, defaults to active status, and supports isFavorite', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'i@example.com');
  const wsA = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'A' })
    .expect(201);
  const wsB = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'B' })
    .expect(201);

  const noteA1 = await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: wsA.body.data.id, title: 'A1' })
    .expect(201);
  await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: wsA.body.data.id, title: 'A2' })
    .expect(201);
  await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: wsB.body.data.id, title: 'B1' })
    .expect(201);

  await request(app)
    .post(`/api/v1/notes/${noteA1.body.data.id}/favorite`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  const listed = await request(app)
    .get(`/api/v1/notes?workspaceId=${wsA.body.data.id}`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(listed.body.data.items).toHaveLength(2);

  const favoritesOnly = await request(app)
    .get(`/api/v1/notes?workspaceId=${wsA.body.data.id}&isFavorite=true`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(favoritesOnly.body.data.items).toHaveLength(1);
  expect(favoritesOnly.body.data.items[0].id).toBe(noteA1.body.data.id);
});

test('listNotes rejects a crafted parentId query parameter', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'j@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);
  await request(app)
    .get(`/api/v1/notes?workspaceId=${ws.body.data.id}&parentId=anything`)
    .set('Authorization', `Bearer ${token}`)
    .expect(400);
});

test('POST / rejects a crafted operator-object field', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'k@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);
  await request(app)
    .post('/api/v1/notes')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: ws.body.data.id, title: { $gt: '' } })
    .expect(400);
});

test('a malformed note id returns 404, not 500', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'l@example.com');
  await request(app)
    .get('/api/v1/notes/not-a-valid-id')
    .set('Authorization', `Bearer ${token}`)
    .expect(404);
});
