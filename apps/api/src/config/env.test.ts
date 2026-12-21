import { loadEnv } from './env';

test('throws listing missing keys when required vars are absent', () => {
  expect(() => loadEnv({})).toThrow(/MONGODB_URI/);
});

test('returns a typed AppEnv when all required vars are present', () => {
  const env = loadEnv({
    NODE_ENV: 'test',
    PORT: '4000',
    MONGODB_URI: 'mongodb://localhost/test',
    REDIS_URL: 'redis://localhost',
    QDRANT_URL: 'http://localhost:6333',
    JWT_ACCESS_SECRET: 'a',
    JWT_REFRESH_SECRET: 'b',
    AI_SERVICE_URL: 'http://localhost:8000',
    INTERNAL_SERVICE_SECRET: 'c',
  });
  expect(env.PORT).toBe(4000);
});
