import express from 'express';
import request from 'supertest';
import { authRateLimiter, destructiveActionRateLimiter } from './rateLimit.js';

test('authRateLimiter responds 429 with an ApiResponse envelope once the limit is exceeded', async () => {
  const app = express().get('/x', authRateLimiter, (_req, res) => res.sendStatus(200));

  let lastRes;
  for (let i = 0; i < 11; i++) {
    lastRes = await request(app).get('/x');
  }

  expect(lastRes!.status).toBe(429);
  expect(lastRes!.body).toEqual({
    success: false,
    error: expect.objectContaining({ code: 'RATE_LIMITED' }),
  });
});

test('destructiveActionRateLimiter responds 429 with an ApiResponse envelope once the limit is exceeded', async () => {
  const app = express().get('/x', destructiveActionRateLimiter, (_req, res) => res.sendStatus(200));

  let lastRes;
  for (let i = 0; i < 11; i++) {
    lastRes = await request(app).get('/x');
  }

  expect(lastRes!.status).toBe(429);
  expect(lastRes!.body).toEqual({
    success: false,
    error: expect.objectContaining({ code: 'RATE_LIMITED' }),
  });
});
