import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { ok, fail } from '../../lib/apiResponse.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { uploadRateLimiter } from '../../middleware/rateLimit.js';
import { WorkspaceNotFoundError } from '../workspaces/workspace.service.js';
import { LocalFileStorage } from './document.storage.js';
import {
  SUPPORTED_MIME_TYPES,
  FileTooLargeError,
  UnsupportedFileTypeError,
} from './document.upload-validation.js';
import {
  createDocument,
  listDocuments,
  getDocument,
  getDocumentFile,
  deleteDocument,
  reprocessDocument,
  DocumentNotFoundError,
} from './document.service.js';

// Only the env fields this router actually needs — same minimal-surface
// pattern as buildHealthRouter(checks) rather than threading the whole
// AppEnv through for the sake of it.
type DocumentRouterEnv = Pick<
  AppEnv,
  'MAX_UPLOAD_SIZE_BYTES' | 'STORAGE_LOCAL_DIR' | 'AI_SERVICE_URL' | 'INTERNAL_SERVICE_SECRET'
>;

const uploadFieldsSchema = z
  .object({
    workspaceId: z.string().min(1),
    title: z.string().optional(),
  })
  .strict();

const listQuerySchema = z
  .object({
    workspaceId: z.string().min(1),
    status: z.enum(['queued', 'processing', 'completed', 'failed']).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().optional(),
  })
  .strict();

// Same chain shape note.routes.ts's handleServiceError uses — one place for
// every handler below to map a service-layer error class to its HTTP shape.
function handleServiceError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof WorkspaceNotFoundError) {
    fail(res, 404, err.message, 'WORKSPACE_NOT_FOUND');
    return;
  }
  if (err instanceof DocumentNotFoundError) {
    fail(res, 404, err.message, 'DOCUMENT_NOT_FOUND');
    return;
  }
  if (err instanceof FileTooLargeError) {
    fail(res, 400, err.message, 'FILE_TOO_LARGE');
    return;
  }
  if (err instanceof UnsupportedFileTypeError) {
    fail(res, 400, err.message, 'UNSUPPORTED_FILE_TYPE');
    return;
  }
  next(err);
}

// RFC 6266's plain `filename=` parameter is a quoted string with no escape
// for `"` or `\` (the quoted-string escape character itself) and no defined
// handling for control characters, and originalFileName is
// attacker-controlled (whatever the uploader's client sent) — strip all
// three before interpolating it. A trailing bare `\` would otherwise escape
// the closing quote and produce a malformed header. Node's http module also
// throws ERR_INVALID_CHAR on setHeader if the value contains anything
// outside printable ASCII, so any remaining non-ASCII codepoint (not just
// adversarial input — a perfectly normal non-English filename) is swapped
// for `_` as well. `filename*=UTF-8''<percent>` (RFC 5987) carries the exact
// original name losslessly for clients that support it.
function contentDispositionFor(originalFileName: string): string {
  // eslint-disable-next-line no-control-regex
  const asciiSafe = originalFileName.replace(/[\x00-\x1f"\\]/g, '').replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(originalFileName);
  return `attachment; filename="${asciiSafe}"; filename*=UTF-8''${encoded}`;
}

export function buildDocumentRouter(env: DocumentRouterEnv): Router {
  const router = Router();

  // Constructed once here, not per request — every handler below closes
  // over this single storage instance.
  const storage = new LocalFileStorage(env.STORAGE_LOCAL_DIR);

  async function deleteVectors(documentId: string): Promise<void> {
    const res = await fetch(`${env.AI_SERVICE_URL}/internal/documents/${documentId}/vectors`, {
      method: 'DELETE',
      headers: { 'X-Internal-Secret': env.INTERNAL_SERVICE_SECRET },
    });
    if (!res.ok) {
      throw new Error(`AI service returned ${res.status} deleting vectors`);
    }
  }

  const upload = multer({
    storage: multer.memoryStorage(),
    // Bounded independently of fileSize — a multipart body can exhaust
    // memory via many/huge non-file fields before the file-size limit is
    // ever checked. This route's form has exactly `workspaceId` and
    // optional `title`, so `files`/`fields` stay tight.
    limits: {
      fileSize: env.MAX_UPLOAD_SIZE_BYTES,
      files: 1,
      fields: 2,
      fieldSize: 4096,
      fieldNameSize: 100,
      fieldNestingDepth: 0,
    },
    fileFilter: (_req, file, cb) => {
      cb(null, SUPPORTED_MIME_TYPES.includes(file.mimetype));
    },
  });

  async function handleUpload(req: Request, res: Response, next: NextFunction): Promise<void> {
    const parsed = uploadFieldsSchema.safeParse(req.body);
    if (!parsed.success) {
      fail(res, 400, 'Invalid upload details', 'VALIDATION_ERROR');
      return;
    }
    // multer's fileFilter rejects an unsupported mimetype by calling back
    // with `false` rather than an error, so the file is simply absent here
    // instead of req.file being populated — treat that the same as the
    // service layer's UnsupportedFileTypeError.
    if (!req.file) {
      fail(res, 400, 'Unsupported file type', 'UNSUPPORTED_FILE_TYPE');
      return;
    }

    try {
      const doc = await createDocument(
        req.userId!,
        {
          workspaceId: parsed.data.workspaceId,
          title: parsed.data.title,
          originalFileName: req.file.originalname,
          mimeType: req.file.mimetype,
          buffer: req.file.buffer,
        },
        { storage, maxUploadSizeBytes: env.MAX_UPLOAD_SIZE_BYTES },
      );
      ok(res, 201, doc);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  }

  router.use(requireAuth());

  router.post('/', uploadRateLimiter, (req, res, next) => {
    // multer rejecting on fileFilter/limits.fileSize surfaces as a
    // MulterError through this callback rather than throwing — catch it
    // here instead of letting it fall into Express's default error path,
    // which would respond outside the ApiResponse envelope.
    upload.single('file')(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          fail(res, 400, 'File too large', 'FILE_TOO_LARGE');
          return;
        }
        // Every other multer limit (field count, field name/value size,
        // part count, unexpected file, ...) is a malformed/oversized
        // request, not a server error — map the whole family to the same
        // envelope instead of enumerating codes one by one and risking a
        // newly-possible code falling through to next() as an unhandled 500.
        fail(res, 400, 'Invalid upload details', 'VALIDATION_ERROR');
        return;
      }
      if (err) {
        next(err);
        return;
      }
      void handleUpload(req, res, next);
    });
  });

  router.get('/', async (req, res, next) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      fail(res, 400, 'Invalid pagination parameters', 'VALIDATION_ERROR');
      return;
    }

    try {
      const result = await listDocuments(req.userId!, parsed.data);
      ok(res, 200, result);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.get('/:id/download', async (req, res, next) => {
    try {
      const file = await getDocumentFile(req.userId!, req.params.id, { storage });
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', contentDispositionFor(file.originalFileName));
      res.send(file.buffer);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const doc = await getDocument(req.userId!, req.params.id);
      ok(res, 200, doc);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      await deleteDocument(req.userId!, req.params.id, { storage, deleteVectors });
      res.status(204).send();
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  router.post('/:id/reprocess', async (req, res, next) => {
    try {
      const doc = await reprocessDocument(req.userId!, req.params.id);
      ok(res, 200, doc);
    } catch (err) {
      handleServiceError(err, res, next);
    }
  });

  return router;
}
