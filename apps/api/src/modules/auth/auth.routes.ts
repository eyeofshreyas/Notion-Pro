import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { ok, fail } from '../../lib/apiResponse.js';
import {
  register,
  login,
  refresh,
  logout,
  getUserById,
  deleteOwnAccount,
  REFRESH_TOKEN_TTL_MS,
  EmailTakenError,
  InvalidCredentialsError,
  SessionReuseError,
  InvalidSessionError,
} from './auth.service.js';
import { requireAuth } from './auth.middleware.js';
import { requireCsrfHeader, issueCsrfCookie } from './csrf.js';
import {
  authRateLimiter,
  refreshRateLimiter,
  destructiveActionRateLimiter,
} from '../../middleware/rateLimit.js';
import { LocalFileStorage } from '../documents/document.storage.js';

const REFRESH_COOKIE_NAME = 'refresh_token';
// Scoped to /api/v1/auth (not just /refresh) so the cookie also reaches
// /logout — a browser only attaches a cookie to requests whose path is the
// same as or nested under the cookie's Path, and /api/v1/auth/logout is a
// sibling of /api/v1/auth/refresh, not nested under it. This also means the
// cookie rides along (unread) on /login, /register, and /me — none of them
// look at it, so this is a deliberate, accepted widening, not a narrowing.
const REFRESH_COOKIE_PATH = '/api/v1/auth';

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_TOKEN_TTL_MS,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
}

// `.strict()` on top of type checks means a crafted value like
// `{ email: { $gt: "" } }` fails validation instead of ever reaching a
// Mongoose query as an operator object — NoSQL-injection-shaped input is
// rejected at the boundary, not relied on to be handled correctly downstream.
const registerSchema = z
  .object({
    name: z.string().min(1),
    email: z.string().email(),
    password: z.string().min(8),
  })
  .strict();

const loginSchema = z
  .object({
    email: z.string().email(),
    password: z.string().min(1),
  })
  .strict();

const deleteAccountSchema = z.object({ currentPassword: z.string().min(1) }).strict();

export function buildAuthRouter(env: Pick<AppEnv, 'STORAGE_LOCAL_DIR'>): Router {
  const router = Router();

  // Constructed once here, not per request — same pattern as
  // buildWorkspaceRouter. deleteOwnAccount's cascade (via
  // forceDeleteWorkspace) needs a FileStorage to clear out every owned
  // workspace's documents.
  const storage = new LocalFileStorage(env.STORAGE_LOCAL_DIR);

  router.post('/register', authRateLimiter, async (req, res, next) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid registration details', 'VALIDATION_ERROR');
      return;
    }

    try {
      const { user } = await register(parsed.data);
      ok(res, 201, user);
    } catch (err) {
      if (err instanceof EmailTakenError) {
        fail(res, 409, err.message, 'EMAIL_TAKEN');
        return;
      }
      next(err);
    }
  });

  router.post('/login', authRateLimiter, async (req, res, next) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid login details', 'VALIDATION_ERROR');
      return;
    }

    try {
      const { email, password } = parsed.data;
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

  // CSRF check runs before the rate limiter: it's a cheap in-memory cookie/
  // header comparison, so running it first means a caller with no CSRF
  // cookie at all (never visited this origin, i.e. not a real session) gets
  // rejected without ever consuming the shared per-IP refresh budget meant
  // for legitimate sessions (NAT/office networks share one IP).
  router.post('/refresh', requireCsrfHeader(), refreshRateLimiter, async (req, res, next) => {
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

  router.post('/logout', requireCsrfHeader(), async (req, res, next) => {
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

  router.get('/me', requireAuth(), async (req, res, next) => {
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

  router.delete('/me', requireAuth(), destructiveActionRateLimiter, async (req, res, next) => {
    const parsed = deleteAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Current password is required', 'VALIDATION_ERROR');
      return;
    }
    try {
      await deleteOwnAccount(req.userId!, parsed.data.currentPassword, { storage });
      clearRefreshCookie(res);
      ok(res, 200, null);
    } catch (err) {
      if (err instanceof InvalidCredentialsError) {
        fail(res, 401, err.message, 'INVALID_CREDENTIALS');
        return;
      }
      next(err);
    }
  });

  return router;
}
