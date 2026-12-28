import { rateLimit } from 'express-rate-limit';
import type { RequestHandler, Response } from 'express';
import type { ApiResponse } from '@notion-pro/shared-types';

function rateLimitedHandler(_req: unknown, res: Response): void {
  const response: ApiResponse<never> = {
    success: false,
    error: { message: 'Too many requests, please try again later', code: 'RATE_LIMITED' },
  };
  res.status(429).json(response);
}

// ponytail: 10 req / 15 min per IP is a reasonable brute-force default, not a
// tuned value — revisit if real traffic needs a different threshold.
export const authRateLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitedHandler,
});

// Deliberately a separate, looser budget from authRateLimiter: a legitimate
// long-lived session refreshes automatically every 15 minutes, and sharing
// register/login's 10-per-15-min bucket would let several real sessions
// behind one IP (NAT/office network) lock each other out of their own
// accounts. Brute-forcing a 32-byte opaque refresh token is infeasible, so
// this exists for resource exhaustion, not credential-guessing.
export const refreshRateLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitedHandler,
});

// ponytail: 20 uploads / 15 min per IP is a reasonable default to blunt
// storage/CPU abuse from repeated uploads, not a tuned value — revisit if
// real usage needs a different threshold.
export const uploadRateLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitedHandler,
});

// ponytail: 60 req / 15 min per IP is a generous default for normal
// interactive search-as-you-type use, not a tuned value — revisit if real
// usage needs a different threshold.
export const searchRateLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitedHandler,
});

// ponytail: 20 req / 15 min per IP, same budget as uploadRateLimiter — a
// reasonable default for an expensive LLM-backed route, not a tuned value.
export const chatRateLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitedHandler,
});

// ponytail: 20 req / 15 min per IP, same budget as chatRateLimiter — the
// other expensive LLM-backed route, not a tuned value.
export const aiToolsRateLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitedHandler,
});

// ponytail: 10 req / 15 min per IP, same budget as authRateLimiter — a
// reasonable brute-force/abuse default for irreversible cascading deletes,
// not a tuned value — revisit if real traffic needs a different threshold.
export const destructiveActionRateLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitedHandler,
});
