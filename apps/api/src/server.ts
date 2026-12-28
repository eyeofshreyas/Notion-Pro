import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { logger } from './lib/logger.js';
import type { AppEnv } from './config/env.js';
import { buildHealthRouter } from './health/health.routes.js';
import type { HealthCheck } from './health/health.service.js';
import { buildAuthRouter } from './modules/auth/auth.routes.js';
import { buildWorkspaceRouter } from './modules/workspaces/workspace.routes.js';
import { noteRouter } from './modules/notes/note.routes.js';
import { buildDocumentRouter } from './modules/documents/document.routes.js';
import { buildSearchRouter } from './modules/search/search.routes.js';
import { buildConversationRouter } from './modules/conversations/conversation.routes.js';
import { buildAiToolsRouter } from './modules/ai-tools/ai-tools.routes.js';
import { fail } from './lib/apiResponse.js';

export function createServer(env: AppEnv, checks: HealthCheck[]): Express {
  const app = express();
  if (env.TRUST_PROXY_HOPS !== undefined) {
    app.set('trust proxy', env.TRUST_PROXY_HOPS);
  }
  app.use(helmet());
  app.use(pinoHttp({ logger }));
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
  app.use(cookieParser());
  app.use(express.json());
  app.use(buildHealthRouter(checks));
  app.use('/api/v1/auth', buildAuthRouter(env));
  app.use('/api/v1/workspaces', buildWorkspaceRouter(env));
  app.use('/api/v1/notes', noteRouter);
  app.use('/api/v1/documents', buildDocumentRouter(env));
  app.use('/api/v1/search', buildSearchRouter(env));
  app.use('/api/v1/conversations', buildConversationRouter(env));
  app.use('/api/v1/ai', buildAiToolsRouter(env));

  // Terminal error handler: every route handler calls next(err) for an
  // unanticipated error (anything not already mapped to a specific status
  // by an instanceof check), and without this, that falls through to
  // Express's default handler, which responds with HTML/plaintext instead
  // of the ApiResponse envelope every other response uses. 4-arg signature
  // is load-bearing — Express only treats a handler as an error handler
  // when it declares exactly 4 parameters.
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    // Express delegates to its own default handler once headers are already
    // sent — writing again here would throw ERR_HTTP_HEADERS_SENT.
    if (res.headersSent) {
      next(err);
      return;
    }
    // Log only a safe projection — plan.md's "avoid logging passwords,
    // tokens, document contents... by default" rules out console.error(err)
    // on the raw error, which could echo request data (e.g. a validation
    // error's offending value).
    const safeError =
      err instanceof Error ? { name: err.name, message: err.message } : { value: String(err) };
    req.log.error(safeError, 'unhandled error');
    fail(res, 500, 'Internal server error', 'INTERNAL_ERROR');
  });

  return app;
}
