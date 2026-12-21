import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { AppEnv } from './config/env.js';
import { buildHealthRouter } from './health/health.routes.js';
import type { HealthCheck } from './health/health.service.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { workspaceRouter } from './modules/workspaces/workspace.routes.js';
import { fail } from './lib/apiResponse.js';

export function createServer(env: AppEnv, checks: HealthCheck[]): Express {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
  app.use(cookieParser());
  app.use(express.json());
  app.use(buildHealthRouter(checks));
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/workspaces', workspaceRouter);

  // Terminal error handler: every route handler calls next(err) for an
  // unanticipated error (anything not already mapped to a specific status
  // by an instanceof check), and without this, that falls through to
  // Express's default handler, which responds with HTML/plaintext instead
  // of the ApiResponse envelope every other response uses. 4-arg signature
  // is load-bearing — Express only treats a handler as an error handler
  // when it declares exactly 4 parameters.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    fail(res, 500, 'Internal server error', 'INTERNAL_ERROR');
  });

  return app;
}
