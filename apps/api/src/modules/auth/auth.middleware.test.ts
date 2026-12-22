import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { signAccessToken } from './tokens.js';
import { requireAuth } from './auth.middleware.js';

// jsonwebtoken is CommonJS — see tokens.ts's own comment on why the default
// import is destructured this way instead of a named import.
const { sign } = jwt;

// vitest config sets JWT_ACCESS_SECRET=test-access-secret for the test env,
// which is what requireAuth() reads internally (same pattern as auth.service.ts).
const SECRET = 'test-access-secret';

function mockRes(): Response {
  const res: Partial<Response> = {
    status: function (this: Response) {
      return this;
    } as Response['status'],
    json: function (this: Response) {
      return this;
    } as Response['json'],
  };
  return res as Response;
}

function mockReq(authorization?: string): Request {
  return { header: (n: string) => (n === 'Authorization' ? authorization : undefined) } as Request;
}

test('requireAuth attaches req.userId for a valid token and calls next()', () => {
  const token = signAccessToken({ sub: 'user-123' }, SECRET);
  const req = mockReq(`Bearer ${token}`);
  const res = mockRes();
  const next = vi.fn();

  requireAuth()(req, res, next);

  expect(req.userId).toBe('user-123');
  expect(next).toHaveBeenCalledOnce();
});

test('requireAuth responds 401 and does not call next() for a missing header', () => {
  const req = mockReq(undefined);
  const res = mockRes();
  const status = vi.spyOn(res, 'status');
  const json = vi.spyOn(res, 'json');
  const next = vi.fn();

  requireAuth()(req, res, next);

  expect(req.userId).toBeUndefined();
  expect(next).not.toHaveBeenCalled();
  expect(status).toHaveBeenCalledWith(401);
  expect(json).toHaveBeenCalledWith({
    success: false,
    error: expect.objectContaining({ message: expect.any(String) }),
  });
});

test('requireAuth responds 401 and does not call next() for an invalid/expired token', () => {
  const req = mockReq('Bearer not-a-real-token');
  const res = mockRes();
  const status = vi.spyOn(res, 'status');
  const next = vi.fn();

  requireAuth()(req, res, next);

  expect(req.userId).toBeUndefined();
  expect(next).not.toHaveBeenCalled();
  expect(status).toHaveBeenCalledWith(401);
});

test('requireAuth responds 401 and does not call next() for a genuinely expired token', () => {
  // signAccessToken hardcodes a 15m expiry with no override param, so build
  // an already-expired token directly with jwt.sign the same way tokens.ts
  // does internally — this exercises verifyAccessToken's expiry check,
  // not just its signature check (which the 'not-a-real-token' case above
  // already covers).
  const token = sign({ sub: 'user-123' }, SECRET, { expiresIn: '-1s' });
  const req = mockReq(`Bearer ${token}`);
  const res = mockRes();
  const next = vi.fn();

  requireAuth()(req, res, next);

  expect(req.userId).toBeUndefined();
  expect(next).not.toHaveBeenCalled();
});
