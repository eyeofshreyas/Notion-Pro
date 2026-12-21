import request from 'supertest';
import { vi } from 'vitest';
import { createServer } from './server';
import { loadEnv, getAccessSecret } from './config/env';
import { signAccessToken } from './modules/auth/tokens';

// Force an unanticipated error (not WorkspaceNotFoundError, not a validation
// error — just a generic failure, standing in for e.g. a DB outage) out of
// a route handler that has no instanceof check for it, to prove it reaches
// the terminal error handler in server.ts rather than Express's default
// HTML error page.
vi.mock('./modules/workspaces/workspace.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./modules/workspaces/workspace.service')>();
  return {
    ...actual,
    getWorkspace: vi.fn().mockRejectedValue(new Error('simulated db outage')),
  };
});

function testEnv() {
  return loadEnv({
    NODE_ENV: 'test',
    PORT: '4000',
    MONGODB_URI: 'mongodb://localhost/test',
    REDIS_URL: 'redis://localhost',
    QDRANT_URL: 'http://localhost:6333',
    JWT_ACCESS_SECRET: getAccessSecret(),
    JWT_REFRESH_SECRET: 'refresh-secret',
    AI_SERVICE_URL: 'http://localhost:8000',
    INTERNAL_SERVICE_SECRET: 'internal-secret',
  });
}

test('an unanticipated error reaches the terminal error handler as an ApiResponse 500', async () => {
  const env = testEnv();
  const app = createServer(env, []);
  const token = signAccessToken({ sub: 'user-1' }, getAccessSecret());

  const res = await request(app)
    .get('/api/v1/workspaces/507f1f77bcf86cd799439011')
    .set('Authorization', `Bearer ${token}`);

  expect(res.status).toBe(500);
  expect(res.body).toEqual({
    success: false,
    error: { message: 'Internal server error', code: 'INTERNAL_ERROR' },
  });
});
