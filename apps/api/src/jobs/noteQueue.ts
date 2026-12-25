import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

// Lazily constructed on first enqueue — most callers of note.service.ts
// (its own test suite included) mock this module entirely and never need a
// real Redis connection just from importing it. Reads REDIS_URL directly
// from process.env, same precedent as env.ts's getAccessSecret: a narrow
// cross-cutting need that doesn't justify threading a full AppEnv through
// every service call.
let queue: Queue<{ noteId: string }> | undefined;

function getQueue(): Queue<{ noteId: string }> {
  if (!queue) {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) throw new Error('REDIS_URL is not set');
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    queue = new Queue('note-ingest', { connection });
  }
  return queue;
}

export async function enqueueNoteIngest(noteId: string): Promise<void> {
  await getQueue().add(
    'ingest',
    { noteId },
    {
      jobId: noteId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      // Frees the jobId slot on completion/failure so a later edit can
      // reuse the same noteId as the job ID — BullMQ rejects adding a job
      // whose jobId is still occupied by a non-removed prior job.
      removeOnComplete: true,
      removeOnFail: true,
    },
  );
}
