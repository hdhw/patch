import { loadEnv } from '@patch/core';
import { connect } from '@patch/db';
import { Services } from '@patch/engine';
import { pino } from 'pino';
import { startWorker } from './worker.ts';

const env = loadEnv();
const log = pino({ level: env.LOG_LEVEL, base: { service: 'worker' } });
const { db, close } = connect(env.DATABASE_URL, env.REVIEW_CONCURRENCY + 12);
const services = new Services(env, db, log);
const worker = await startWorker(services);
log.info({ concurrency: env.REVIEW_CONCURRENCY }, 'worker ready');

let stopping = false;
async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'finishing running jobs');
  const clean = await worker.close();
  log.info({ clean }, 'stopped');
  await services.close();
  await close();
  process.exit(0);
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(signal));
