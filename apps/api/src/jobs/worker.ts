import { Worker } from "bullmq";
import type { AppEnv } from "../config/env";

export function createWorker(env: AppEnv): Worker {
  const redisUrl = new URL(env.REDIS_URL);
  return new Worker(
    "phase1-noop",
    async () => {
      // no real job logic until Phase 4
    },
    {
      connection: {
        host: redisUrl.hostname,
        port: Number(redisUrl.port) || 6379,
      },
    },
  );
}
