import { loadEnv } from './config/env.js';
import { createWorker } from './jobs/worker.js';

const worker = createWorker(loadEnv(process.env));
console.log('worker listening on document-ingest queue');

process.on('SIGTERM', () => worker.close());
