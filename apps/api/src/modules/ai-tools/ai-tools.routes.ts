import { Router, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { ok, fail } from '../../lib/apiResponse.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { aiToolsRateLimiter } from '../../middleware/rateLimit.js';
import { NoteNotFoundError } from '../notes/note.service.js';
import { DocumentNotFoundError } from '../documents/document.service.js';
import {
  generateSummary,
  createSummary,
  listSummaries,
  deleteSummary,
  generateFlashcards,
  createFlashcardSet,
  listFlashcardSets,
  deleteFlashcardSet,
  generateQuiz,
  createQuiz,
  listQuizzes,
  deleteQuiz,
  generateConcepts,
  createConceptList,
  listConceptLists,
  deleteConceptList,
  EmptySourceContentError,
  ChatServiceUnavailableError,
  AiToolRecordNotFoundError,
} from './ai-tools.service.js';

type AiToolsRouterEnv = Pick<AppEnv, 'AI_SERVICE_URL' | 'INTERNAL_SERVICE_SECRET'>;

const acceptSummarySchema = z.object({ content: z.string().min(1) }).strict();

const acceptFlashcardSetSchema = z
  .object({
    cards: z.array(z.object({ front: z.string().min(1), back: z.string().min(1) }).strict()).min(1),
  })
  .strict();

const acceptQuizSchema = z
  .object({
    questions: z
      .array(z.object({ question: z.string().min(1), answer: z.string().min(1) }).strict())
      .min(1),
  })
  .strict();

const acceptConceptListSchema = z
  .object({
    concepts: z
      .array(z.object({ term: z.string().min(1), explanation: z.string().min(1) }).strict())
      .min(1),
  })
  .strict();

function parseSourceType(raw: string): 'note' | 'document' | null {
  if (raw === 'notes') return 'note';
  if (raw === 'documents') return 'document';
  return null;
}

function handleServiceError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof NoteNotFoundError || err instanceof DocumentNotFoundError) {
    fail(res, 404, err.message, 'SOURCE_NOT_FOUND');
    return;
  }
  if (err instanceof EmptySourceContentError) {
    fail(res, 422, err.message, 'EMPTY_SOURCE_CONTENT');
    return;
  }
  if (err instanceof ChatServiceUnavailableError) {
    fail(res, 502, err.message, 'AI_SERVICE_UNAVAILABLE');
    return;
  }
  if (err instanceof AiToolRecordNotFoundError) {
    fail(res, 404, err.message, 'RECORD_NOT_FOUND');
    return;
  }
  next(err);
}

export function buildAiToolsRouter(env: AiToolsRouterEnv): Router {
  const router = Router();

  router.use(requireAuth());

  router.post(
    '/:sourceType/:sourceId/summaries/generate',
    aiToolsRateLimiter,
    async (req, res, next) => {
      const sourceType = parseSourceType(String(req.params.sourceType));
      if (!sourceType) {
        fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
        return;
      }

      try {
        const result = await generateSummary(req.userId!, sourceType, String(req.params.sourceId), {
          aiServiceUrl: env.AI_SERVICE_URL,
          internalServiceSecret: env.INTERNAL_SERVICE_SECRET,
        });
        ok(res, 200, result);
      } catch (err) {
        handleServiceError(err, res, next);
      }
    },
  );

  router.post('/:sourceType/:sourceId/summaries', async (req, res, next) => {
    const sourceType = parseSourceType(String(req.params.sourceType));
    if (!sourceType) {
      fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
      return;
    }

    const parsed = acceptSummarySchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid summary content', 'VALIDATION_ERROR');
      return;
    }

    try {
      const summary = await createSummary(
        req.userId!,
        sourceType,
        String(req.params.sourceId),
        parsed.data.content,
      );
      ok(res, 201, summary);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.get('/:sourceType/:sourceId/summaries', async (req, res, next) => {
    const sourceType = parseSourceType(String(req.params.sourceType));
    if (!sourceType) {
      fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
      return;
    }

    try {
      const items = await listSummaries(req.userId!, sourceType, String(req.params.sourceId));
      ok(res, 200, items);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.delete('/summaries/:recordId', async (req, res, next) => {
    try {
      await deleteSummary(req.userId!, String(req.params.recordId));
      ok(res, 200, { deleted: true });
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.post(
    '/:sourceType/:sourceId/flashcard-sets/generate',
    aiToolsRateLimiter,
    async (req, res, next) => {
      const sourceType = parseSourceType(String(req.params.sourceType));
      if (!sourceType) {
        fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
        return;
      }

      try {
        const result = await generateFlashcards(
          req.userId!,
          sourceType,
          String(req.params.sourceId),
          {
            aiServiceUrl: env.AI_SERVICE_URL,
            internalServiceSecret: env.INTERNAL_SERVICE_SECRET,
          },
        );
        ok(res, 200, result);
      } catch (err) {
        handleServiceError(err, res, next);
      }
    },
  );

  router.post('/:sourceType/:sourceId/flashcard-sets', async (req, res, next) => {
    const sourceType = parseSourceType(String(req.params.sourceType));
    if (!sourceType) {
      fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
      return;
    }

    const parsed = acceptFlashcardSetSchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid flashcard set', 'VALIDATION_ERROR');
      return;
    }

    try {
      const flashcardSet = await createFlashcardSet(
        req.userId!,
        sourceType,
        String(req.params.sourceId),
        parsed.data.cards,
      );
      ok(res, 201, flashcardSet);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.get('/:sourceType/:sourceId/flashcard-sets', async (req, res, next) => {
    const sourceType = parseSourceType(String(req.params.sourceType));
    if (!sourceType) {
      fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
      return;
    }

    try {
      const items = await listFlashcardSets(req.userId!, sourceType, String(req.params.sourceId));
      ok(res, 200, items);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.delete('/flashcard-sets/:recordId', async (req, res, next) => {
    try {
      await deleteFlashcardSet(req.userId!, String(req.params.recordId));
      ok(res, 200, { deleted: true });
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.post(
    '/:sourceType/:sourceId/quizzes/generate',
    aiToolsRateLimiter,
    async (req, res, next) => {
      const sourceType = parseSourceType(String(req.params.sourceType));
      if (!sourceType) {
        fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
        return;
      }

      try {
        const result = await generateQuiz(req.userId!, sourceType, String(req.params.sourceId), {
          aiServiceUrl: env.AI_SERVICE_URL,
          internalServiceSecret: env.INTERNAL_SERVICE_SECRET,
        });
        ok(res, 200, result);
      } catch (err) {
        handleServiceError(err, res, next);
      }
    },
  );

  router.post('/:sourceType/:sourceId/quizzes', async (req, res, next) => {
    const sourceType = parseSourceType(String(req.params.sourceType));
    if (!sourceType) {
      fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
      return;
    }

    const parsed = acceptQuizSchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid quiz', 'VALIDATION_ERROR');
      return;
    }

    try {
      const quiz = await createQuiz(
        req.userId!,
        sourceType,
        String(req.params.sourceId),
        parsed.data.questions,
      );
      ok(res, 201, quiz);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.get('/:sourceType/:sourceId/quizzes', async (req, res, next) => {
    const sourceType = parseSourceType(String(req.params.sourceType));
    if (!sourceType) {
      fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
      return;
    }

    try {
      const items = await listQuizzes(req.userId!, sourceType, String(req.params.sourceId));
      ok(res, 200, items);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.delete('/quizzes/:recordId', async (req, res, next) => {
    try {
      await deleteQuiz(req.userId!, String(req.params.recordId));
      ok(res, 200, { deleted: true });
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.post(
    '/:sourceType/:sourceId/concept-lists/generate',
    aiToolsRateLimiter,
    async (req, res, next) => {
      const sourceType = parseSourceType(String(req.params.sourceType));
      if (!sourceType) {
        fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
        return;
      }

      try {
        const result = await generateConcepts(
          req.userId!,
          sourceType,
          String(req.params.sourceId),
          {
            aiServiceUrl: env.AI_SERVICE_URL,
            internalServiceSecret: env.INTERNAL_SERVICE_SECRET,
          },
        );
        ok(res, 200, result);
      } catch (err) {
        handleServiceError(err, res, next);
      }
    },
  );

  router.post('/:sourceType/:sourceId/concept-lists', async (req, res, next) => {
    const sourceType = parseSourceType(String(req.params.sourceType));
    if (!sourceType) {
      fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
      return;
    }

    const parsed = acceptConceptListSchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid concept list', 'VALIDATION_ERROR');
      return;
    }

    try {
      const conceptList = await createConceptList(
        req.userId!,
        sourceType,
        String(req.params.sourceId),
        parsed.data.concepts,
      );
      ok(res, 201, conceptList);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.get('/:sourceType/:sourceId/concept-lists', async (req, res, next) => {
    const sourceType = parseSourceType(String(req.params.sourceType));
    if (!sourceType) {
      fail(res, 400, 'Invalid source type', 'VALIDATION_ERROR');
      return;
    }

    try {
      const items = await listConceptLists(req.userId!, sourceType, String(req.params.sourceId));
      ok(res, 200, items);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.delete('/concept-lists/:recordId', async (req, res, next) => {
    try {
      await deleteConceptList(req.userId!, String(req.params.recordId));
      ok(res, 200, { deleted: true });
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  return router;
}
