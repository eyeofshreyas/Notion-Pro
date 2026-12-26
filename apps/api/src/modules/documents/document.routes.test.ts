import path from 'node:path';
import os from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { buildAuthRouter } from '../auth/auth.routes.js';
import { buildWorkspaceRouter } from '../workspaces/workspace.routes.js';
import { buildDocumentRouter } from './document.routes.js';
import { createDocument } from './document.service.js';
import { LocalFileStorage, type FileStorage } from './document.storage.js';
import { User } from '../auth/user.model.js';
import { Session } from '../auth/session.model.js';
import { Workspace } from '../workspaces/workspace.model.js';
import { Document } from './document.model.js';
import { enqueueDocumentIngest } from '../../jobs/documentQueue.js';

// createDocument/reprocessDocument enqueue through the real BullMQ/Redis
// queue — none of these tests have (or need) a Redis connection, same
// precedent as document.service.test.ts.
vi.mock('../../jobs/documentQueue.js', () => ({ enqueueDocumentIngest: vi.fn() }));

let mongod: MongoMemoryServer;
let storageDir: string;
let ipCounter = 0;
let deps: { storage: FileStorage; maxUploadSizeBytes: number };

function buildApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.headers['x-forwarded-for'] = `10.0.4.${++ipCounter}`;
    next();
  });
  app.use('/api/v1/auth', buildAuthRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }));
  app.use(
    '/api/v1/workspaces',
    buildWorkspaceRouter({ STORAGE_LOCAL_DIR: '/tmp/phase8-unused-storage' }),
  );
  app.use(
    '/api/v1/documents',
    buildDocumentRouter({
      MAX_UPLOAD_SIZE_BYTES: 20 * 1024 * 1024,
      STORAGE_LOCAL_DIR: storageDir,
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

// The service layer takes a raw ownerId string, not a token — pull the JWT's
// `sub` claim (set to the user's Mongo _id at login, see auth.service.ts) so
// direct service calls land under the same owner the HTTP routes see.
function ownerIdFromToken(token: string): string {
  const decoded = jwt.decode(token) as { sub: string };
  return decoded.sub;
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  storageDir = mkdtempSync(path.join(os.tmpdir(), 'doc-routes-'));
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
  rmSync(storageDir, { recursive: true, force: true });
});

beforeEach(() => {
  deps = { storage: new LocalFileStorage(storageDir), maxUploadSizeBytes: 20 * 1024 * 1024 };
});

afterEach(async () => {
  await User.deleteMany({});
  await Session.deleteMany({});
  await Workspace.deleteMany({});
  await Document.deleteMany({});
  vi.clearAllMocks();
});

test('document endpoints require authentication', async () => {
  const app = buildApp();
  await request(app).get('/api/v1/documents?workspaceId=anything').expect(401);
});

test('uploading a supported file returns 201 with status queued', async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'upload-ok@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${userAToken}`)
    .send({ name: 'WS' })
    .expect(201);

  const res = await request(app)
    .post('/api/v1/documents')
    .set('Authorization', `Bearer ${userAToken}`)
    .field('workspaceId', ws.body.data.id)
    .attach('file', Buffer.from('plain text content'), {
      filename: 'notes.txt',
      contentType: 'text/plain',
    });
  expect(res.status).toBe(201);
  expect(res.body.data.status).toBe('queued');
  expect(enqueueDocumentIngest).toHaveBeenCalledWith(res.body.data.id);
});

test('uploading an unsupported file type returns 400', async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'upload-bad@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${userAToken}`)
    .send({ name: 'WS' })
    .expect(201);

  const res = await request(app)
    .post('/api/v1/documents')
    .set('Authorization', `Bearer ${userAToken}`)
    .field('workspaceId', ws.body.data.id)
    .attach('file', Buffer.from('MZ'), {
      filename: 'evil.exe',
      contentType: 'application/x-msdownload',
    });
  expect(res.status).toBe(400);
  expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
});

test('uploading under a nonexistent workspace returns 404', async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'upload-nows@example.com');

  const res = await request(app)
    .post('/api/v1/documents')
    .set('Authorization', `Bearer ${userAToken}`)
    .field('workspaceId', new mongoose.Types.ObjectId().toString())
    .attach('file', Buffer.from('hi'), { filename: 'a.txt', contentType: 'text/plain' });
  expect(res.status).toBe(404);
  expect(res.body.error.code).toBe('WORKSPACE_NOT_FOUND');
});

test("getting another user's document returns 404, not 403", async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'owner-a@example.com');
  const userBToken = await registerAndLogin(app, 'owner-b@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${userAToken}`)
    .send({ name: 'WS' })
    .expect(201);

  const doc = await createDocument(
    ownerIdFromToken(userAToken),
    {
      workspaceId: ws.body.data.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );
  const res = await request(app)
    .get(`/api/v1/documents/${doc.id}`)
    .set('Authorization', `Bearer ${userBToken}`);
  expect(res.status).toBe(404);
});

test('download sets Content-Disposition with the original filename', async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'download@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${userAToken}`)
    .send({ name: 'WS' })
    .expect(201);

  const doc = await createDocument(
    ownerIdFromToken(userAToken),
    {
      workspaceId: ws.body.data.id,
      originalFileName: 'my report.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );
  const res = await request(app)
    .get(`/api/v1/documents/${doc.id}/download`)
    .set('Authorization', `Bearer ${userAToken}`);
  expect(res.status).toBe(200);
  expect(res.headers['content-disposition']).toContain('my report.txt');
  expect(res.headers['content-type']).toContain('text/plain');
  expect(res.text).toBe('hi');
});

test('listDocuments scopes to the given workspace', async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'list@example.com');
  const wsA = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${userAToken}`)
    .send({ name: 'A' })
    .expect(201);
  const wsB = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${userAToken}`)
    .send({ name: 'B' })
    .expect(201);

  await createDocument(
    ownerIdFromToken(userAToken),
    {
      workspaceId: wsA.body.data.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('1'),
    },
    deps,
  );
  await createDocument(
    ownerIdFromToken(userAToken),
    {
      workspaceId: wsB.body.data.id,
      originalFileName: 'b.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('2'),
    },
    deps,
  );

  const res = await request(app)
    .get(`/api/v1/documents?workspaceId=${wsA.body.data.id}`)
    .set('Authorization', `Bearer ${userAToken}`)
    .expect(200);
  expect(res.body.data.items).toHaveLength(1);
  expect(res.body.data.items[0].originalFileName).toBe('a.txt');
});

test('reprocess resets a failed document back to queued', async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'reprocess@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${userAToken}`)
    .send({ name: 'WS' })
    .expect(201);

  const doc = await createDocument(
    ownerIdFromToken(userAToken),
    {
      workspaceId: ws.body.data.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );
  await Document.updateOne(
    { _id: doc.id },
    { $set: { status: 'failed', processingError: 'oops' } },
  );

  const res = await request(app)
    .post(`/api/v1/documents/${doc.id}/reprocess`)
    .set('Authorization', `Bearer ${userAToken}`)
    .expect(200);
  expect(res.body.data.status).toBe('queued');
});

test('deleting a document removes it', async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'delete@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${userAToken}`)
    .send({ name: 'WS' })
    .expect(201);

  const doc = await createDocument(
    ownerIdFromToken(userAToken),
    {
      workspaceId: ws.body.data.id,
      originalFileName: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );

  await request(app)
    .delete(`/api/v1/documents/${doc.id}`)
    .set('Authorization', `Bearer ${userAToken}`)
    .expect(204);

  await request(app)
    .get(`/api/v1/documents/${doc.id}`)
    .set('Authorization', `Bearer ${userAToken}`)
    .expect(404);
});

test('a malformed document id returns 404, not 500', async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'malformed@example.com');
  await request(app)
    .get('/api/v1/documents/not-a-valid-id')
    .set('Authorization', `Bearer ${userAToken}`)
    .expect(404);
});

test('download of a filename ending in a backslash does not produce a malformed header', async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'backslash@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${userAToken}`)
    .send({ name: 'WS' })
    .expect(201);

  const doc = await createDocument(
    ownerIdFromToken(userAToken),
    {
      workspaceId: ws.body.data.id,
      originalFileName: 'a\\',
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );

  const res = await request(app)
    .get(`/api/v1/documents/${doc.id}/download`)
    .set('Authorization', `Bearer ${userAToken}`);
  expect(res.status).toBe(200);
  // The closing quote on the plain filename= parameter must not be escaped
  // away by a trailing backslash — the value between the quotes must not
  // itself end in an unescaped backslash.
  const header = res.headers['content-disposition'];
  const plainMatch = header.match(/filename="([^]*?)"/);
  expect(plainMatch).not.toBeNull();
  expect(plainMatch![1]).not.toMatch(/\\$/);
  expect(header).toContain("filename*=UTF-8''");
});

test('download of a non-ASCII filename succeeds with an ASCII-safe plain filename and a UTF-8 extended one', async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'nonascii@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${userAToken}`)
    .send({ name: 'WS' })
    .expect(201);

  const nonAsciiName = '报告😀.txt';
  const doc = await createDocument(
    ownerIdFromToken(userAToken),
    {
      workspaceId: ws.body.data.id,
      originalFileName: nonAsciiName,
      mimeType: 'text/plain',
      buffer: Buffer.from('hi'),
    },
    deps,
  );

  const res = await request(app)
    .get(`/api/v1/documents/${doc.id}/download`)
    .set('Authorization', `Bearer ${userAToken}`);
  expect(res.status).toBe(200);
  const header = res.headers['content-disposition'];
  const plainMatch = header.match(/filename="([^]*?)"/);
  expect(plainMatch).not.toBeNull();

  expect(plainMatch![1]).toMatch(/^[\x20-\x7e]*$/);
  expect(header).toContain(`filename*=UTF-8''${encodeURIComponent(nonAsciiName)}`);
});

test('uploading with more form fields than allowed is rejected with a clean 400', async () => {
  const app = buildApp();
  const userAToken = await registerAndLogin(app, 'toomanyfields@example.com');
  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${userAToken}`)
    .send({ name: 'WS' })
    .expect(201);

  const res = await request(app)
    .post('/api/v1/documents')
    .set('Authorization', `Bearer ${userAToken}`)
    .field('workspaceId', ws.body.data.id)
    .field('title', 'a title')
    .field('extraField', 'this pushes the field count past the limit')
    .attach('file', Buffer.from('plain text content'), {
      filename: 'notes.txt',
      contentType: 'text/plain',
    });
  expect(res.status).toBe(400);
  expect(res.body.error.code).toBe('VALIDATION_ERROR');
});
