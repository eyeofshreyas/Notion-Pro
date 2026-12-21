import { Router } from 'express';
import { getHealthStatus, type HealthCheck } from './health.service.js';

export function buildHealthRouter(checks: HealthCheck[]): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    const result = await getHealthStatus(checks);
    res.status(result.status === 'ok' ? 200 : 503).json(result);
  });

  return router;
}
