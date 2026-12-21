import express from 'express';
import request from 'supertest';
import { buildHealthRouter } from './health.routes';

test('GET /health returns 200 when all checks pass', async () => {
  const app = express().use(buildHealthRouter([{ name: 'mongo', check: async () => {} }]));
  const res = await request(app).get('/health');
  expect(res.status).toBe(200);
  expect(res.body.status).toBe('ok');
});

test('GET /health returns 503 when a check fails', async () => {
  const app = express().use(
    buildHealthRouter([
      {
        name: 'mongo',
        check: async () => {
          throw new Error('down');
        },
      },
    ]),
  );
  const res = await request(app).get('/health');
  expect(res.status).toBe(503);
  expect(res.body.status).toBe('degraded');
});
