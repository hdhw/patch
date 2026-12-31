import { loadEnv } from '@patch/core';
import { connect } from '@patch/db';
import { Services } from '@patch/engine';
import { pino } from 'pino';
import { buildApp } from './app.ts';

const env = loadEnv();
const log = pino({
  level: env.LOG_LEVEL, base: { service: 'api' },
  // Query strings can hold sign-in codes, so only the path is logged.
  serializers: { req: (r: { method: string; url: string; ip: string }) => ({ method: r.method, path: r.url.split('?')[0], ip: r.ip }) },
});
const { db, close } = connect(env.DATABASE_URL);
const services = new Services(env, db, log);
const app = await buildApp(services, log);
await app.listen({ host: '0.0.0.0', port: env.API_PORT });

let stopping = false;
async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'shutting down');
  // Open chat streams get a moment to finish.
  setTimeout(() => process.exit(1), 25_000).unref();
  await app.close();
  await services.close();
  await close();
  process.exit(0);
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(signal));
