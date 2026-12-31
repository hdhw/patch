import { sql } from '@patch/db';
import type { Services } from './services.ts';

export const COMPONENTS = ['database', 'redis', 'worker', 'github', 'analyzer'] as const;
export type Component = (typeof COMPONENTS)[number];
export interface Health { component: Component; ok: boolean; latencyMs: number | null }

const HEARTBEAT = 'patch:worker:', TTL = 90;
export interface WorkerInfo { id: string; host: string; pid: number; startedAt: string; concurrency: number; memoryMb: number }
export const heartbeat = (s: Services, w: WorkerInfo) => s.redis.set(HEARTBEAT + w.id, JSON.stringify(w), 'EX', TTL);
export const endHeartbeat = (s: Services, id: string) => s.redis.del(HEARTBEAT + id);

export async function workers(s: Services): Promise<WorkerInfo[]> {
  const keys: string[] = [];
  for await (const batch of s.redis.scanStream({ match: `${HEARTBEAT}*` })) keys.push(...(batch as string[]));
  if (!keys.length) return [];
  return (await s.redis.mget(keys)).flatMap((v) => (v ? [JSON.parse(v) as WorkerInfo] : []));
}

/** Measures each dependency now. The analyzer is left out when none is configured. */
export async function checkHealth(s: Services): Promise<Health[]> {
  const probe = async (component: Component, fn: () => Promise<boolean>): Promise<Health> => {
    const started = performance.now();
    const timeout = new Promise<boolean>((r) => setTimeout(r, 5000, false).unref());
    const ok = await Promise.race([fn(), timeout]).catch(() => false);
    return { component, ok, latencyMs: ok ? Math.round(performance.now() - started) : null };
  };
  const reach = (url: string) => fetch(url, { signal: AbortSignal.timeout(5000) }).then(async (r) => (await r.body?.cancel(), r.status < 500));
  return Promise.all([
    probe('database', async () => (await s.db.execute(sql`select 1`), true)),
    probe('redis', async () => (await s.redis.ping()) === 'PONG'),
    probe('worker', async () => (await workers(s)).length > 0),
    probe('github', () => reach(`${s.env.GITHUB_API_URL}/zen`)),
    ...(s.env.ANALYZER_URL ? [probe('analyzer', () => reach(`${s.env.ANALYZER_URL}/healthz`))] : []),
  ]);
}
