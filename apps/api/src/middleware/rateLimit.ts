import { rateLimit } from 'express-rate-limit';
import type { RequestHandler } from 'express';
import type { ApiResponse } from '@notion-pro/shared-types';

// ponytail: 10 req / 15 min per IP is a reasonable brute-force default, not a
// tuned value — revisit if real traffic needs a different threshold.
export const authRateLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    const response: ApiResponse<never> = {
      success: false,
      error: { message: 'Too many requests, please try again later', code: 'RATE_LIMITED' },
    };
    res.status(429).json(response);
  },
});
