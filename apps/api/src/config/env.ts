import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.string(),
  PORT: z.coerce.number(),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  MONGODB_URI: z.string(),
  REDIS_URL: z.string(),
  QDRANT_URL: z.string(),
  JWT_ACCESS_SECRET: z.string(),
  JWT_REFRESH_SECRET: z.string(),
  AI_SERVICE_URL: z.string(),
  INTERNAL_SERVICE_SECRET: z.string(),
  // Optional, default-off: how many hops of X-Forwarded-For to trust for
  // req.ip (used by the rate limiters). Unset keeps today's behavior
  // (req.ip = raw socket address), which is correct in dev/test and behind
  // no proxy. Setting it is a deployment-topology decision (Phase 9,
  // once there's a real reverse proxy in front of the API) — wiring only.
  TRUST_PROXY_HOPS: z.coerce.number().optional(),
  MAX_UPLOAD_SIZE_BYTES: z.coerce.number().default(20971520),
  STORAGE_LOCAL_DIR: z.string().default('./data/uploads'),
  LOG_LEVEL: z.string().default('info'),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const missing = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
    throw new Error(
      `Invalid environment configuration — missing or invalid: ${missing.join(', ')}`,
    );
  }
  return result.data;
}

// Shared by auth.service.ts and auth.middleware.ts — both need the access
// token secret but neither holds a loaded AppEnv, so this reads process.env
// directly (same shape as loadEnv, just for the one field callers need without
// validating the whole environment).
export function getAccessSecret(source: NodeJS.ProcessEnv = process.env): string {
  const secret = source.JWT_ACCESS_SECRET;
  if (!secret) throw new Error('JWT_ACCESS_SECRET is not set');
  return secret;
}
