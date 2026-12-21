import { loadEnv } from "./config/env";
import { createWorker } from "./jobs/worker";

const worker = createWorker(loadEnv(process.env));
console.log("worker listening on phase1-noop queue");

process.on("SIGTERM", () => worker.close());
