import { RedisMemoryServer } from 'redis-memory-server';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext { redisUrl: string }
}

/** A real Redis for the whole run. CI can point TEST_REDIS_URL at its own. */
export default async function setup(project: TestProject) {
  if (process.env.TEST_REDIS_URL) return void project.provide('redisUrl', process.env.TEST_REDIS_URL);
  const server = new RedisMemoryServer();
  project.provide('redisUrl', `redis://127.0.0.1:${await server.getPort()}`);
  return async () => void (await server.stop());
}
