import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { buildAuthRouter } from '../auth/auth.routes.js';
import { buildWorkspaceRouter } from '../workspaces/workspace.routes.js';
import { buildConversationRouter } from './conversation.routes.js';
import { User } from '../auth/user.model.js';
import { Session } from '../auth/session.model.js';
import { Workspace } from '../workspaces/workspace.model.js';
import { Conversation } from './conversation.model.js';
import { Message } from './message.model.js';

let mongod: MongoMemoryServer;
let ipCounter = 0;

function buildApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.headers['x-forwarded-for'] = `10.0.9.${++ipCounter}`;
    next();
  });
  app.use('/api/v1/auth', buildAuthRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }));
  app.use(
    '/api/v1/workspaces',
    buildWorkspaceRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }),
  );
  app.use(
    '/api/v1/conversations',
    buildConversationRouter({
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
  await Conversation.deleteMany({});
  await Message.deleteMany({});
  await Workspace.deleteMany({});
  await User.deleteMany({});
  await Session.deleteMany({});
});

test('POST / rejects an invalid body', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'a@example.com');
  const res = await request(app)
    .post('/api/v1/conversations')
    .set('Authorization', `Bearer ${token}`)
    .send({});
  expect(res.status).toBe(400);
});

test("a user cannot read, message, or delete another user's conversation", async () => {
  const app = buildApp();
  const tokenA = await registerAndLogin(app, 'a@example.com');
  const tokenB = await registerAndLogin(app, 'b@example.com');
  const wsRes = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ name: 'WS' });
  const convRes = await request(app)
    .post('/api/v1/conversations')
    .set('Authorization', `Bearer ${tokenA}`)
    .send({ workspaceId: wsRes.body.data.id });
  const conversationId = convRes.body.data.id;

  const getRes = await request(app)
    .get(`/api/v1/conversations/${conversationId}`)
    .set('Authorization', `Bearer ${tokenB}`);
  expect(getRes.status).toBe(404);

  const messageRes = await request(app)
    .post(`/api/v1/conversations/${conversationId}/messages`)
    .set('Authorization', `Bearer ${tokenB}`)
    .send({ content: 'hi' });
  expect(messageRes.status).toBe(404);

  const deleteRes = await request(app)
    .delete(`/api/v1/conversations/${conversationId}`)
    .set('Authorization', `Bearer ${tokenB}`);
  expect(deleteRes.status).toBe(404);
});

test('POST /:id/messages returns 502 and persists nothing when the AI service is unreachable', async () => {
  const app = buildApp();
  const token = await registerAndLogin(app, 'a@example.com');
  const wsRes = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'WS' });
  const convRes = await request(app)
    .post('/api/v1/conversations')
    .set('Authorization', `Bearer ${token}`)
    .send({ workspaceId: wsRes.body.data.id });

  const res = await request(app)
    .post(`/api/v1/conversations/${convRes.body.data.id}/messages`)
    .set('Authorization', `Bearer ${token}`)
    .send({ content: 'hi' });

  expect(res.status).toBe(502);
  expect(res.body.error.code).toBe('AI_SERVICE_UNAVAILABLE');
  expect(await Message.countDocuments({})).toBe(0);
});
