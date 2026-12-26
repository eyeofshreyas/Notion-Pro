import { Redis } from 'ioredis';
import mongoose from 'mongoose';
import { loadEnv } from './config/env.js';
import type { HealthCheck } from './health/health.service.js';
import { createServer } from './server.js';
import { logger } from './lib/logger.js';

const env = loadEnv(process.env);

mongoose.connect(env.MONGODB_URI).catch(() => {
  // connection errors surface through the health check's ping instead
});

const redis = new Redis(env.REDIS_URL, { lazyConnect: true, retryStrategy: () => null });
redis.on('error', () => {
  // connection errors surface through the health check's ping instead
});
redis.connect().catch(() => {
  // connection errors surface through the health check's ping instead
});

const checks: HealthCheck[] = [
  {
    name: 'mongo',
    check: async () => {
      if (!mongoose.connection.db) throw new Error('mongo not connected');
      await mongoose.connection.db.admin().ping();
    },
  },
  {
    name: 'redis',
    check: async () => {
      await redis.ping();
    },
  },
];

createServer(env, checks).listen(env.PORT, () => {
  logger.info(`api listening on port ${env.PORT}`);
});
