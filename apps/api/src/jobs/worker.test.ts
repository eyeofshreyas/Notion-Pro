import { Worker } from "bullmq";
import { Redis } from "ioredis";
import type { AppEnv } from "../config/env";
import { createWorker } from "./worker";

vi.mock("bullmq", () => ({
  Worker: vi.fn(function () {
    return { on: vi.fn() };
  }),
}));
vi.mock("ioredis", () => ({
  Redis: vi.fn(function () {
    return { disconnect: vi.fn() };
  }),
}));

const testEnv: AppEnv = {
  NODE_ENV: "test",
  PORT: 4000,
  MONGODB_URI: "mongodb://localhost/test",
  REDIS_URL: "redis://localhost:6379",
  QDRANT_URL: "http://localhost:6333",
  JWT_ACCESS_SECRET: "a",
  JWT_REFRESH_SECRET: "b",
  AI_SERVICE_URL: "http://localhost:8000",
  INTERNAL_SERVICE_SECRET: "c",
};

test("createWorker constructs a BullMQ Worker for the phase1-noop queue", () => {
  createWorker(testEnv);

  // ioredis owns REDIS_URL parsing — no manual host/port reconstruction,
  // and no real network call since both bullmq and ioredis are mocked.
  expect(Redis).toHaveBeenCalledWith(
    testEnv.REDIS_URL,
    expect.objectContaining({ maxRetriesPerRequest: null }),
  );

  const redisInstance = vi.mocked(Redis).mock.instances[0];
  expect(Worker).toHaveBeenCalledWith(
    "phase1-noop",
    expect.any(Function),
    expect.objectContaining({ connection: redisInstance }),
  );
});

test("disconnects its own redis connection when the worker closes", () => {
  const worker = createWorker(testEnv);
  const redisInstance = vi.mocked(Redis).mock.results.at(-1)?.value;

  // BullMQ marks a connection we construct ourselves as "shared" and
  // skips disconnecting it on close — without this listener the process
  // would hang after SIGTERM even though the worker reports closed.
  const closedCall = vi.mocked(worker.on).mock.calls.find(([event]) => event === "closed") as
    | [string, () => void]
    | undefined;
  closedCall?.[1]();

  expect(redisInstance.disconnect).toHaveBeenCalled();
});
