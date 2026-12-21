import { Worker } from "bullmq";
import type { AppEnv } from "../config/env";
import { createWorker } from "./worker";

vi.mock("bullmq", () => ({ Worker: vi.fn() }));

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
  expect(Worker).toHaveBeenCalledWith(
    "phase1-noop",
    expect.any(Function),
    expect.objectContaining({
      connection: expect.objectContaining({ host: "localhost", port: 6379 }),
    }),
  );
});
