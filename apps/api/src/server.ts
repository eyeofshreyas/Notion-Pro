import express, { type Express } from 'express';
import type { AppEnv } from './config/env.js';
import { buildHealthRouter } from './health/health.routes.js';
import type { HealthCheck } from './health/health.service.js';

export function createServer(_env: AppEnv, checks: HealthCheck[]): Express {
  const app = express();
  app.use(buildHealthRouter(checks));
  return app;
}
