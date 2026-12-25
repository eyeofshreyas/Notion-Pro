import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

vi.mock('bullmq', () => ({
  Queue: vi.fn(function () {
    return { add: vi.fn() };
  }),
}));
vi.mock('ioredis', () => ({
  Redis: vi.fn(function () {
    return {};
  }),
}));

beforeEach(() => {
  process.env.REDIS_URL = 'redis://localhost:6379';
  vi.clearAllMocks();
  vi.resetModules();
});

test('lazily constructs a single Queue("note-ingest") connection, reused across calls', async () => {
  const { enqueueNoteIngest } = await import('./noteQueue');

  await enqueueNoteIngest('note-1');
  await enqueueNoteIngest('note-2');

  expect(Redis).toHaveBeenCalledTimes(1);
  expect(Redis).toHaveBeenCalledWith(
    'redis://localhost:6379',
    expect.objectContaining({ maxRetriesPerRequest: null }),
  );
  expect(Queue).toHaveBeenCalledTimes(1);
  expect(Queue).toHaveBeenCalledWith(
    'note-ingest',
    expect.objectContaining({ connection: expect.anything() }),
  );
});

test('adds an "ingest" job with the noteId data and reusable-jobId options', async () => {
  const { enqueueNoteIngest } = await import('./noteQueue');

  await enqueueNoteIngest('note-42');

  const queueInstance = vi.mocked(Queue).mock.instances[0];
  expect(queueInstance.add).toHaveBeenCalledWith(
    'ingest',
    { noteId: 'note-42' },
    {
      jobId: 'note-42',
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: true,
      removeOnFail: true,
    },
  );
});

test('throws a clear error when REDIS_URL is not set', async () => {
  delete process.env.REDIS_URL;
  const { enqueueNoteIngest } = await import('./noteQueue');

  await expect(enqueueNoteIngest('note-1')).rejects.toThrow('REDIS_URL is not set');
});
