import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { buildAuthRouter } from './auth.routes.js';
import { buildWorkspaceRouter } from '../workspaces/workspace.routes.js';
import { User } from './user.model.js';
import { Session } from './session.model.js';
import { Workspace } from '../workspaces/workspace.model.js';
import { CSRF_COOKIE_NAME } from './csrf.js';

let mongod: MongoMemoryServer;

// authRateLimiter is a module-level singleton (by design — it's one shared
// bucket per real client IP in production), so every test in this file would
// otherwise share one rate-limit counter. Trusting X-Forwarded-For and giving
// each test its own fake IP isolates them without touching production code.
let ipCounter = 0;

function buildApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.headers['x-forwarded-for'] = `10.0.0.${++ipCounter}`;
    next();
  });
  app.use('/api/v1/auth', buildAuthRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }));
  app.use(
    '/api/v1/workspaces',
    buildWorkspaceRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }),
  );
  return app;
}

async function registerAndLogin(app: express.Express, email: string): Promise<string> {
  await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Ada', email, password: 's3cret-password' })
    .expect(201);

  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: 's3cret-password' })
    .expect(200);

  return loginRes.body.data.accessToken as string;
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
});

function extractCookie(setCookieHeader: string[], name: string): string {
  const raw = setCookieHeader.find((c) => c.startsWith(`${name}=`));
  if (!raw) throw new Error(`cookie ${name} not set`);
  return raw.split(';')[0].split('=')[1];
}

test('register then login then access /me with the returned access token', async () => {
  const app = buildApp();

  await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Ada', email: 'ada@example.com', password: 's3cret-password' })
    .expect(201);

  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'ada@example.com', password: 's3cret-password' })
    .expect(200);

  expect(loginRes.body.success).toBe(true);
  const { accessToken } = loginRes.body.data;
  expect(typeof accessToken).toBe('string');
  // the refresh token is cookie-only, never in the body
  expect(loginRes.body.data.refreshToken).toBeUndefined();

  const meRes = await request(app)
    .get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(200);

  expect(meRes.body.success).toBe(true);
  expect(meRes.body.data.email).toBe('ada@example.com');
  expect(meRes.body.data.passwordHash).toBeUndefined();
});

test('register rejects a duplicate email with 409, not a raw Mongo error', async () => {
  const app = buildApp();
  await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Ada', email: 'ada@example.com', password: 's3cret-password' })
    .expect(201);

  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Ada2', email: 'ada@example.com', password: 'other-password' })
    .expect(409);

  expect(res.body.success).toBe(false);
});

test('login with the wrong password returns 401', async () => {
  const app = buildApp();
  await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Ada', email: 'ada@example.com', password: 's3cret-password' })
    .expect(201);

  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'ada@example.com', password: 'wrong' })
    .expect(401);

  expect(res.body.success).toBe(false);
});

test('/me without a token returns 401', async () => {
  const app = buildApp();
  const res = await request(app).get('/api/v1/auth/me').expect(401);
  expect(res.body.success).toBe(false);
});

test('/refresh without the CSRF header returns 403', async () => {
  const app = buildApp();
  await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Ada', email: 'ada@example.com', password: 's3cret-password' })
    .expect(201);

  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'ada@example.com', password: 's3cret-password' })
    .expect(200);

  const setCookie = loginRes.headers['set-cookie'] as unknown as string[];
  const refreshCookie = extractCookie(setCookie, 'refresh_token');

  const res = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', `refresh_token=${refreshCookie}`)
    .expect(403);

  expect(res.body.success).toBe(false);
});

test('/refresh with a matching CSRF header rotates the session and returns a new access token', async () => {
  const app = buildApp();
  await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Ada', email: 'ada@example.com', password: 's3cret-password' })
    .expect(201);

  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'ada@example.com', password: 's3cret-password' })
    .expect(200);

  const setCookie = loginRes.headers['set-cookie'] as unknown as string[];
  const refreshCookie = extractCookie(setCookie, 'refresh_token');
  const csrfCookie = extractCookie(setCookie, CSRF_COOKIE_NAME);

  const refreshRes = await request(app)
    .post('/api/v1/auth/refresh')
    .set(
      'Cookie',
      [`refresh_token=${refreshCookie}`, `${CSRF_COOKIE_NAME}=${csrfCookie}`].join('; '),
    )
    .set('X-CSRF-Token', csrfCookie)
    .expect(200);

  expect(refreshRes.body.success).toBe(true);
  expect(typeof refreshRes.body.data.accessToken).toBe('string');
});

test('the refresh cookie is scoped to /api/v1/auth, not just /api/v1/auth/refresh, so it also reaches /logout', async () => {
  const app = buildApp();
  await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Ada', email: 'ada@example.com', password: 's3cret-password' })
    .expect(201);

  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'ada@example.com', password: 's3cret-password' })
    .expect(200);

  const setCookie = loginRes.headers['set-cookie'] as unknown as string[];
  const refreshCookieHeader = setCookie.find((c) => c.startsWith('refresh_token='));
  expect(refreshCookieHeader).toContain('Path=/api/v1/auth');
  expect(refreshCookieHeader).not.toContain('Path=/api/v1/auth/refresh');
});

test('register rejects a malformed body with 400, not a 500', async () => {
  const app = buildApp();
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Ada', email: 'not-an-email', password: 'short' })
    .expect(400);

  expect(res.body.success).toBe(false);
});

test('register rejects a NoSQL-injection-shaped email instead of passing an object to the query layer', async () => {
  const app = buildApp();
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Ada', email: { $gt: '' }, password: 's3cret-password' })
    .expect(400);

  expect(res.body.success).toBe(false);
});

test('login rejects a NoSQL-injection-shaped email with 400', async () => {
  const app = buildApp();
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: { $gt: '' }, password: 'whatever' })
    .expect(400);

  expect(res.body.success).toBe(false);
});

test('DELETE /api/v1/auth/me requires the current password and deletes the account', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'del@x.com');
  await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' })
    .expect(201);

  await request(app)
    .delete('/api/v1/auth/me')
    .set('Authorization', `Bearer ${token}`)
    .send({ currentPassword: 'wrong' })
    .expect(401);

  await request(app)
    .delete('/api/v1/auth/me')
    .set('Authorization', `Bearer ${token}`)
    .send({ currentPassword: 's3cret-password' }) // matches registerAndLogin's fixed password
    .expect(200);

  await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
});

test('/logout without the CSRF header returns 403', async () => {
  const app = buildApp();
  await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Ada', email: 'ada@example.com', password: 's3cret-password' })
    .expect(201);

  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'ada@example.com', password: 's3cret-password' })
    .expect(200);

  const setCookie = loginRes.headers['set-cookie'] as unknown as string[];
  const refreshCookie = extractCookie(setCookie, 'refresh_token');

  const res = await request(app)
    .post('/api/v1/auth/logout')
    .set('Cookie', `refresh_token=${refreshCookie}`)
    .expect(403);

  expect(res.body.success).toBe(false);
});
