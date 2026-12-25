import { Router, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { ok, fail } from '../../lib/apiResponse.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { searchRateLimiter } from '../../middleware/rateLimit.js';
import { WorkspaceNotFoundError } from '../workspaces/workspace.service.js';
import { search } from './search.service.js';

// Only the env fields this router actually needs — same minimal-surface
// pattern document.routes.ts's DocumentRouterEnv uses.
type SearchRouterEnv = Pick<AppEnv, 'AI_SERVICE_URL' | 'INTERNAL_SERVICE_SECRET'>;

// `.strict()` for the same reason note.routes.ts/workspace.routes.ts use
// it: a crafted body like `{ query: { $gt: "" } }` fails validation here
// instead of ever reaching the Mongoose query layer.
const searchBodySchema = z
  .object({
    workspaceId: z.string().min(1),
    query: z.string().min(1),
    sourceType: z.enum(['note', 'document']).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

function handleServiceError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof WorkspaceNotFoundError) {
    fail(res, 404, err.message, 'WORKSPACE_NOT_FOUND');
    return;
  }
  next(err);
}

export function buildSearchRouter(env: SearchRouterEnv): Router {
  const router = Router();

  router.use(requireAuth());

  router.post('/', searchRateLimiter, async (req, res, next) => {
    const parsed = searchBodySchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid search request', 'VALIDATION_ERROR');
      return;
    }

    try {
      const results = await search(req.userId!, parsed.data, {
        aiServiceUrl: env.AI_SERVICE_URL,
        internalServiceSecret: env.INTERNAL_SERVICE_SECRET,
      });
      ok(res, 200, results);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  return router;
}
