import { Router, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { ok, fail } from '../../lib/apiResponse.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { chatRateLimiter } from '../../middleware/rateLimit.js';
import { WorkspaceNotFoundError } from '../workspaces/workspace.service.js';
import {
  createConversation,
  listConversations,
  getConversation,
  deleteConversation,
  askQuestion,
  ConversationNotFoundError,
  InvalidSourceScopeError,
  ChatServiceUnavailableError,
} from './conversation.service.js';

// Only the env fields this router actually needs — same minimal-surface
// pattern as buildSearchRouter(env)/buildDocumentRouter(env).
type ConversationRouterEnv = Pick<AppEnv, 'AI_SERVICE_URL' | 'INTERNAL_SERVICE_SECRET'>;

// `.strict()` for the same reason every other module's schemas use it: a
// crafted body like `{ workspaceId: { $gt: "" } }` fails validation here
// instead of ever reaching the Mongoose query layer.
const scopeSchema = z
  .object({
    type: z.enum(['workspace', 'selected_sources']),
    sourceIds: z.array(z.string()).optional(),
  })
  .strict();

const createConversationSchema = z
  .object({
    workspaceId: z.string().min(1),
    title: z.string().optional(),
    scope: scopeSchema.optional(),
  })
  .strict();

const listQuerySchema = z
  .object({
    workspaceId: z.string().min(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().optional(),
  })
  .strict();

const askMessageSchema = z.object({ content: z.string().min(1) }).strict();

function handleServiceError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof WorkspaceNotFoundError) {
    fail(res, 404, err.message, 'WORKSPACE_NOT_FOUND');
    return;
  }
  if (err instanceof ConversationNotFoundError) {
    fail(res, 404, err.message, 'CONVERSATION_NOT_FOUND');
    return;
  }
  if (err instanceof InvalidSourceScopeError) {
    fail(res, 400, err.message, 'INVALID_SOURCE_SCOPE');
    return;
  }
  if (err instanceof ChatServiceUnavailableError) {
    fail(res, 502, err.message, 'AI_SERVICE_UNAVAILABLE');
    return;
  }
  next(err);
}

export function buildConversationRouter(env: ConversationRouterEnv): Router {
  const router = Router();

  router.use(requireAuth());

  router.post('/', async (req, res, next) => {
    const parsed = createConversationSchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid conversation details', 'VALIDATION_ERROR');
      return;
    }

    try {
      const conversation = await createConversation(req.userId!, parsed.data);
      ok(res, 201, conversation);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.get('/', async (req, res, next) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      fail(res, 400, 'Invalid pagination parameters', 'VALIDATION_ERROR');
      return;
    }

    try {
      const result = await listConversations(req.userId!, parsed.data);
      ok(res, 200, result);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const result = await getConversation(req.userId!, req.params.id);
      ok(res, 200, result);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      await deleteConversation(req.userId!, req.params.id);
      ok(res, 200, { deleted: true });
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.post('/:id/messages', chatRateLimiter, async (req, res, next) => {
    const parsed = askMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid message', 'VALIDATION_ERROR');
      return;
    }

    try {
      const result = await askQuestion(req.userId!, String(req.params.id), parsed.data, {
        aiServiceUrl: env.AI_SERVICE_URL,
        internalServiceSecret: env.INTERNAL_SERVICE_SECRET,
      });
      ok(res, 200, result);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  return router;
}
