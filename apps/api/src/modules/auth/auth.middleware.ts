import type { RequestHandler, Response } from 'express';
import type { ApiResponse } from '@notion-pro/shared-types';
import { verifyAccessToken } from './tokens.js';

// Request.userId is declared in ../../types/express.d.ts, picked up
// automatically by tsconfig's "include": ["src"] — no import needed.

function getAccessSecret(): string {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) throw new Error('JWT_ACCESS_SECRET is not set');
  return secret;
}

function unauthorized(res: Response): void {
  const response: ApiResponse<never> = {
    success: false,
    error: { message: 'Missing or invalid access token', code: 'UNAUTHORIZED' },
  };
  res.status(401).json(response);
}

export function requireAuth(): RequestHandler {
  return (req, res, next) => {
    const header = req.header('Authorization');
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;

    if (!token) {
      unauthorized(res);
      return;
    }

    try {
      const payload = verifyAccessToken(token, getAccessSecret());
      req.userId = payload.sub;
    } catch {
      // verifyAccessToken throws on any invalid/expired/tampered token (jsonwebtoken's
      // own error types) — never let that propagate as an unhandled exception, always
      // collapse to a clean 401.
      unauthorized(res);
      return;
    }

    next();
  };
}
