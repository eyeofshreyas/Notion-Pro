import { Router } from 'express';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { ok, fail } from '../../lib/apiResponse.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { destructiveActionRateLimiter } from '../../middleware/rateLimit.js';
import { LocalFileStorage } from '../documents/document.storage.js';
import {
  createWorkspace,
  listWorkspaces,
  getWorkspace,
  updateWorkspace,
  deleteWorkspace,
  WorkspaceNotFoundError,
  WorkspaceNotEmptyError,
} from './workspace.service.js';

// `.strict()` for the same reason auth.routes.ts uses it: a crafted body like
// `{ name: { $gt: "" } }` fails validation here instead of ever reaching the
// Mongoose query layer.
const createWorkspaceSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
  })
  .strict();

const updateWorkspaceSchema = z
  .object({
    name: z.string().min(1).optional(),
    description: z.string().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'At least one field is required');

const listQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().optional(),
  })
  .strict();

export function buildWorkspaceRouter(env: Pick<AppEnv, 'STORAGE_LOCAL_DIR'>): Router {
  const router = Router();

  // Constructed once here, not per request — same pattern as
  // buildDocumentRouter. deleteWorkspace's cascade needs a FileStorage to
  // hand off to cleanupDocumentArtifacts for every document it clears out.
  const storage = new LocalFileStorage(env.STORAGE_LOCAL_DIR);

  router.use(requireAuth());

  router.post('/', async (req, res, next) => {
    const parsed = createWorkspaceSchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid workspace details', 'VALIDATION_ERROR');
      return;
    }

    try {
      const workspace = await createWorkspace(req.userId!, parsed.data);
      ok(res, 201, workspace);
    } catch (err) {
      next(err);
    }
  });

  router.get('/', async (req, res, next) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      fail(res, 400, 'Invalid pagination parameters', 'VALIDATION_ERROR');
      return;
    }

    try {
      const result = await listWorkspaces(req.userId!, parsed.data);
      ok(res, 200, result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const workspace = await getWorkspace(req.userId!, req.params.id);
      ok(res, 200, workspace);
    } catch (err) {
      if (err instanceof WorkspaceNotFoundError) {
        fail(res, 404, err.message, 'WORKSPACE_NOT_FOUND');
        return;
      }
      next(err);
    }
  });

  router.patch('/:id', async (req, res, next) => {
    const parsed = updateWorkspaceSchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid workspace details', 'VALIDATION_ERROR');
      return;
    }

    try {
      const workspace = await updateWorkspace(req.userId!, req.params.id, parsed.data);
      ok(res, 200, workspace);
    } catch (err) {
      if (err instanceof WorkspaceNotFoundError) {
        fail(res, 404, err.message, 'WORKSPACE_NOT_FOUND');
        return;
      }
      next(err);
    }
  });

  router.delete('/:id', destructiveActionRateLimiter, async (req, res, next) => {
    try {
      await deleteWorkspace(req.userId!, String(req.params.id), { storage });
      ok(res, 200, null);
    } catch (err) {
      if (err instanceof WorkspaceNotFoundError) {
        fail(res, 404, err.message, 'WORKSPACE_NOT_FOUND');
        return;
      }
      if (err instanceof WorkspaceNotEmptyError) {
        fail(res, 409, err.message, 'WORKSPACE_NOT_EMPTY');
        return;
      }
      next(err);
    }
  });

  return router;
}
