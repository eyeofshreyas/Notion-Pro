import { randomBytes, timingSafeEqual } from 'crypto';
import { RequestHandler, Response } from 'express';
import type { ApiResponse } from '@notion-pro/shared-types';

export const CSRF_COOKIE_NAME = '__Host-csrf_token';

export function issueCsrfCookie(res: Response): string {
  const token = randomBytes(32).toString('hex');
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false,
    secure: true,
    sameSite: 'strict',
    path: '/',
  });
  return token;
}

function rejectCsrf(res: Response): void {
  const response: ApiResponse<never> = {
    success: false,
    error: { message: 'CSRF token mismatch', code: 'CSRF_TOKEN_MISMATCH' },
  };
  res.status(403).json(response);
}

export function requireCsrfHeader(): RequestHandler {
  return (req, res, next) => {
    const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
    const headerToken = req.header('X-CSRF-Token');

    if (!cookieToken || !headerToken) {
      rejectCsrf(res);
      return;
    }

    try {
      if (!timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))) {
        rejectCsrf(res);
        return;
      }
    } catch {
      rejectCsrf(res);
      return;
    }

    next();
  };
}
