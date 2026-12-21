import { Router, type Response } from 'express';
import type { ApiResponse } from '@notion-pro/shared-types';
import {
  register,
  login,
  refresh,
  logout,
  getUserById,
  EmailTakenError,
  InvalidCredentialsError,
  SessionReuseError,
  InvalidSessionError,
} from './auth.service.js';
import { requireAuth } from './auth.middleware.js';
import { requireCsrfHeader, issueCsrfCookie } from './csrf.js';
import { authRateLimiter } from '../../middleware/rateLimit.js';

const REFRESH_COOKIE_NAME = 'refresh_token';
const REFRESH_COOKIE_PATH = '/api/v1/auth/refresh';

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
}

function ok<T>(res: Response, status: number, data: T): void {
  const response: ApiResponse<T> = { success: true, data };
  res.status(status).json(response);
}

function fail(res: Response, status: number, message: string, code: string): void {
  const response: ApiResponse<never> = { success: false, error: { message, code } };
  res.status(status).json(response);
}

export const authRouter = Router();

authRouter.post('/register', authRateLimiter, async (req, res, next) => {
  try {
    const { name, email, password } = req.body ?? {};
    const { user } = await register({ name, email, password });
    ok(res, 201, user);
  } catch (err) {
    if (err instanceof EmailTakenError) {
      fail(res, 409, err.message, 'EMAIL_TAKEN');
      return;
    }
    next(err);
  }
});

authRouter.post('/login', authRateLimiter, async (req, res, next) => {
  try {
    const { email, password } = req.body ?? {};
    const meta = { userAgent: req.get('user-agent'), ip: req.ip };
    const { accessToken, refreshToken, user } = await login({ email, password }, meta);

    setRefreshCookie(res, refreshToken);
    issueCsrfCookie(res);
    ok(res, 200, { accessToken, user });
  } catch (err) {
    if (err instanceof InvalidCredentialsError) {
      fail(res, 401, err.message, 'INVALID_CREDENTIALS');
      return;
    }
    next(err);
  }
});

authRouter.post('/refresh', requireCsrfHeader(), async (req, res, next) => {
  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
  if (!rawRefreshToken) {
    fail(res, 401, 'Missing refresh token', 'MISSING_REFRESH_TOKEN');
    return;
  }

  try {
    const meta = { userAgent: req.get('user-agent'), ip: req.ip };
    const { accessToken, refreshToken } = await refresh(rawRefreshToken, meta);

    setRefreshCookie(res, refreshToken);
    issueCsrfCookie(res);
    ok(res, 200, { accessToken });
  } catch (err) {
    if (err instanceof SessionReuseError) {
      clearRefreshCookie(res);
      fail(res, 401, err.message, 'SESSION_REUSE_DETECTED');
      return;
    }
    if (err instanceof InvalidSessionError) {
      clearRefreshCookie(res);
      fail(res, 401, err.message, 'INVALID_SESSION');
      return;
    }
    next(err);
  }
});

authRouter.post('/logout', requireCsrfHeader(), async (req, res, next) => {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    if (rawRefreshToken) {
      await logout(rawRefreshToken);
    }
    clearRefreshCookie(res);
    ok(res, 200, null);
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth(), async (req, res, next) => {
  try {
    const user = await getUserById(req.userId!);
    if (!user) {
      fail(res, 401, 'User not found', 'UNAUTHORIZED');
      return;
    }
    ok(res, 200, user);
  } catch (err) {
    next(err);
  }
});
