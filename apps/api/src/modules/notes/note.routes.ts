import { Router, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { ok, fail } from '../../lib/apiResponse.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { WorkspaceNotFoundError } from '../workspaces/workspace.service.js';
import {
  createNote,
  listNotes,
  getNote,
  updateNote,
  trashNote,
  restoreNote,
  archiveNote,
  toggleFavorite,
  NoteNotFoundError,
  InvalidParentError,
  NoteConflictError,
} from './note.service.js';

// `.strict()` for the same reason workspace.routes.ts uses it: a crafted
// body like `{ title: { $gt: "" } }` fails validation here instead of ever
// reaching the Mongoose query layer.
const createNoteSchema = z
  .object({
    workspaceId: z.string().min(1),
    title: z.string().optional(),
    parentId: z.string().nullable().optional(),
    content: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

// No `parentId` filter here by design — Task 2's listNotes doesn't accept
// one (deliberately cut as unused/untested surface), so it isn't exposed as
// a query parameter either.
const listQuerySchema = z
  .object({
    workspaceId: z.string().min(1),
    status: z.enum(['active', 'archived', 'trashed']).optional(),
    isFavorite: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().optional(),
  })
  .strict();

const updateNoteSchema = z
  .object({
    title: z.string().optional(),
    // A single emoji, so a generous cap rather than an exact length — a
    // ZWJ sequence (e.g. a family emoji) is several codepoints long.
    icon: z.string().max(32).nullable().optional(),
    content: z.record(z.string(), z.unknown()).optional(),
    contentVersion: z.number().int().optional(),
    parentId: z.string().nullable().optional(),
    tags: z.array(z.string()).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'At least one field is required')
  .refine(
    (data) => data.content === undefined || data.contentVersion !== undefined,
    'contentVersion is required when content is present',
  );

export const noteRouter = Router();

noteRouter.use(requireAuth());

// Shared across every handler below: four service error types, each with a
// fixed status/code, same `instanceof` mapping pattern workspace.routes.ts
// uses inline — pulled into one place here because notes has more error
// types than workspaces did, so every handler needs this same chain.
function handleServiceError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof WorkspaceNotFoundError) {
    fail(res, 404, err.message, 'WORKSPACE_NOT_FOUND');
    return;
  }
  if (err instanceof NoteNotFoundError) {
    fail(res, 404, err.message, 'NOTE_NOT_FOUND');
    return;
  }
  if (err instanceof InvalidParentError) {
    fail(res, 400, err.message, 'INVALID_PARENT');
    return;
  }
  if (err instanceof NoteConflictError) {
    fail(res, 409, err.message, 'NOTE_CONFLICT');
    return;
  }
  next(err);
}

noteRouter.post('/', async (req, res, next) => {
  const parsed = createNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    fail(res, 400, 'Invalid note details', 'VALIDATION_ERROR');
    return;
  }

  try {
    const note = await createNote(req.userId!, parsed.data);
    ok(res, 201, note);
  } catch (err) {
    handleServiceError(err, res, next);
  }
});

noteRouter.get('/', async (req, res, next) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    fail(res, 400, 'Invalid pagination parameters', 'VALIDATION_ERROR');
    return;
  }

  try {
    const result = await listNotes(req.userId!, parsed.data);
    ok(res, 200, result);
  } catch (err) {
    handleServiceError(err, res, next);
  }
});

noteRouter.get('/:id', async (req, res, next) => {
  try {
    const note = await getNote(req.userId!, req.params.id);
    ok(res, 200, note);
  } catch (err) {
    handleServiceError(err, res, next);
  }
});

noteRouter.patch('/:id', async (req, res, next) => {
  const parsed = updateNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    fail(res, 400, 'Invalid note details', 'VALIDATION_ERROR');
    return;
  }

  try {
    const note = await updateNote(req.userId!, req.params.id, parsed.data);
    ok(res, 200, note);
  } catch (err) {
    handleServiceError(err, res, next);
  }
});

noteRouter.delete('/:id', async (req, res, next) => {
  try {
    const note = await trashNote(req.userId!, req.params.id);
    ok(res, 200, note);
  } catch (err) {
    handleServiceError(err, res, next);
  }
});

noteRouter.post('/:id/restore', async (req, res, next) => {
  try {
    const note = await restoreNote(req.userId!, req.params.id);
    ok(res, 200, note);
  } catch (err) {
    handleServiceError(err, res, next);
  }
});

noteRouter.post('/:id/archive', async (req, res, next) => {
  try {
    const note = await archiveNote(req.userId!, req.params.id);
    ok(res, 200, note);
  } catch (err) {
    handleServiceError(err, res, next);
  }
});

noteRouter.post('/:id/favorite', async (req, res, next) => {
  try {
    const note = await toggleFavorite(req.userId!, req.params.id);
    ok(res, 200, note);
  } catch (err) {
    handleServiceError(err, res, next);
  }
});
