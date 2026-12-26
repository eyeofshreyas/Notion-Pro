import mongoose from 'mongoose';
import { loadEnv } from './config/env.js';
import { createWorker, createNoteWorker } from './jobs/worker.js';
import { logger } from './lib/logger.js';

const env = loadEnv(process.env);

// Unlike index.ts's fire-and-forget connect (a health-check endpoint surfaces
// a failure later), the worker has no health check — the job processor and
// the 'failed' handler both hit Mongo on every job via the default buffered
// connection, so without connecting first here they'd just hang until
// Mongoose's buffer timeout and then throw. Fail fast instead.
mongoose
  .connect(env.MONGODB_URI)
  .then(() => {
    const worker = createWorker(env);
    logger.info('worker listening on document-ingest queue');
    process.on('SIGTERM', () => worker.close());

    const noteWorker = createNoteWorker(env);
    logger.info('worker listening on note-ingest queue');
    process.on('SIGTERM', () => noteWorker.close());
  })
  .catch((err: unknown) => {
    const safeError =
      err instanceof Error ? { name: err.name, message: err.message } : { value: String(err) };
    logger.error(safeError, '[worker] failed to connect to MongoDB');
    process.exit(1);
  });
