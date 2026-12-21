import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.string(),
  PORT: z.coerce.number(),
  MONGODB_URI: z.string(),
  REDIS_URL: z.string(),
  QDRANT_URL: z.string(),
  JWT_ACCESS_SECRET: z.string(),
  JWT_REFRESH_SECRET: z.string(),
  AI_SERVICE_URL: z.string(),
  INTERNAL_SERVICE_SECRET: z.string(),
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
