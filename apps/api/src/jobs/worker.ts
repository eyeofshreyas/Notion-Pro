import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import type { AppEnv } from '../config/env.js';
import { processDocumentIngestJob } from './documentIngest.job.js';
import { processNoteIngestJob } from './noteIngest.job.js';
import { LocalFileStorage } from '../modules/documents/document.storage.js';
import { Document } from '../modules/documents/document.model.js';
import { logger } from '../lib/logger.js';

export function createWorker(env: AppEnv): Worker {
  // BullMQ requires maxRetriesPerRequest: null on a Worker's connection.
  // Hand the raw REDIS_URL to ioredis's own parser (as src/index.ts already
  // does) instead of hand-rolling host/port — that silently drops auth, db
  // index, and TLS scheme.
  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const storage = new LocalFileStorage(env.STORAGE_LOCAL_DIR);
  const worker = new Worker(
    'document-ingest',
    (job: Job<{ documentId: string }>) =>
      processDocumentIngestJob(job.data.documentId, {
        storage,
        aiServiceUrl: env.AI_SERVICE_URL,
        internalServiceSecret: env.INTERNAL_SERVICE_SECRET,
      }),
    { connection },
  );
  // BullMQ treats a connection we constructed ourselves as "shared" and
  // deliberately leaves it open on worker.close() — without this, the
  // process never exits on SIGTERM.
  worker.on('closed', () => connection.disconnect());
  // Only once BullMQ has exhausted every retry (attemptsMade reaches the
  // job's configured attempts) does a transient failure become a permanent,
  // user-visible one — a job still mid-retry is left in 'processing', which
  // is still accurate since a later attempt may yet succeed.
  worker.on('failed', async (job, err) => {
    // BullMQ's emit() neither awaits nor catches a listener's rejected
    // promise, so any throw here (the Mongo write below included) becomes an
    // unhandled rejection that can take down the whole process under
    // Node's default behavior — wrap the body so a transient failure here
    // is merely logged, not fatal. There's nothing left to retry either way:
    // this only runs once BullMQ has exhausted every attempt.
    try {
      if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
      const safeError =
        err instanceof Error ? { name: err.name, message: err.message } : { value: String(err) };
      logger.error(safeError, '[worker] document ingest job failed after all attempts');
      await Document.updateOne(
        { _id: job.data.documentId },
        {
          $set: {
            status: 'failed',
            // User-visible field — never the raw error message, which could
            // leak internal/provider details. The real error is logged above.
            processingError: 'Document processing failed after multiple attempts',
          },
        },
      );
    } catch (handlerErr) {
      const safeHandlerError =
        handlerErr instanceof Error
          ? { name: handlerErr.name, message: handlerErr.message }
          : { value: String(handlerErr) };
      logger.error(safeHandlerError, '[worker] failed to record exhausted-retry failure');
    }
  });
  return worker;
}

export function createNoteWorker(env: AppEnv): Worker {
  // Own Redis connection, same reasoning as createWorker's: BullMQ requires
  // maxRetriesPerRequest: null on a Worker's connection.
  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const worker = new Worker(
    'note-ingest',
    (job: Job<{ noteId: string }>) =>
      processNoteIngestJob(job.data.noteId, {
        aiServiceUrl: env.AI_SERVICE_URL,
        internalServiceSecret: env.INTERNAL_SERVICE_SECRET,
      }),
    { connection },
  );
  // Same reasoning as createWorker's 'closed' handler — a connection we
  // constructed ourselves is treated as "shared" by BullMQ and left open on
  // worker.close() otherwise, which would hang the process on SIGTERM.
  worker.on('closed', () => connection.disconnect());
  // No 'failed' handler here — unlike Document, Note has no status field to
  // write a permanent failure onto, so there's nothing left to do once
  // BullMQ exhausts its retries beyond BullMQ's own logging.
  return worker;
}
