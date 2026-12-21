import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { AppEnv } from '../config/env.js';

export function createWorker(env: AppEnv): Worker {
  // BullMQ requires maxRetriesPerRequest: null on a Worker's connection.
  // Hand the raw REDIS_URL to ioredis's own parser (as src/index.ts already
  // does) instead of hand-rolling host/port — that silently drops auth, db
  // index, and TLS scheme.
  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const worker = new Worker(
    'phase1-noop',
    async () => {
      // no real job logic until Phase 4
    },
    { connection },
  );
  // BullMQ treats a connection we constructed ourselves as "shared" and
  // deliberately leaves it open on worker.close() — without this, the
  // process never exits on SIGTERM.
  worker.on('closed', () => connection.disconnect());
  return worker;
}
