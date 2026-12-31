import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { NoModelError } from '@patch/ai';
import { safeError } from '@patch/core';
import { and, eq, inArray, repositories, reviews } from '@patch/db';
import { applyDelivery, endHeartbeat, failDelivery, heartbeat, indexRepo, type QueueName, ReviewStopped, runReview, type Services } from '@patch/engine';
import { RateLimitError } from '@patch/github';
import { DelayedError, type Job, UnrecoverableError, Worker } from 'bullmq';
import { maintenance } from './maintenance.ts';

type Data = { id: string; repoId: string };

export async function startWorker(s: Services, { tickMs = 60_000 } = {}) {
  const id = randomUUID(), startedAt = new Date().toISOString();
  const beat = () => heartbeat(s, { id, host: hostname(), pid: process.pid, startedAt, concurrency: s.env.REVIEW_CONCURRENCY, memoryMb: Math.round(process.memoryUsage().rss / 1e6) });
  await beat();
  const timer = setInterval(() => void beat().catch(() => {}), 30_000);

  const handlers: Record<QueueName, { concurrency: number; run: (d: Data) => Promise<unknown>; failed: (d: Data, e: Error, final: boolean) => Promise<unknown> }> = {
    webhooks: { concurrency: 8, run: (d) => applyDelivery(s, d.id), failed: (d, e, final) => failDelivery(s, d.id, e, final) },
    reviews: {
      concurrency: s.env.REVIEW_CONCURRENCY,
      run: (d) => runReview(s, d.id).catch((e: unknown) => {
        if (e instanceof ReviewStopped) return;
        throw e;
      }),
      failed: (d, e, final) => s.db.update(reviews).set({ error: safeError(e), ...(final ? { status: 'failed' as const, stage: null, finishedAt: new Date() } : {}) }).where(and(eq(reviews.id, d.id), inArray(reviews.status, ['queued', 'running']))),
    },
    index: { concurrency: 2, run: (d) => indexRepo(s, d.repoId), failed: (d, e, final) => s.db.update(repositories).set({ indexError: safeError(e), ...(final ? { indexStatus: 'failed' as const } : {}) }).where(eq(repositories.id, d.repoId)) },
    maintenance: { concurrency: 1, run: () => maintenance(s), failed: async () => {} },
  };

  const workers = (Object.keys(handlers) as QueueName[]).map((name) => {
    const { concurrency, run, failed } = handlers[name];
    const w = new Worker<Data>(name, async (job: Job<Data>, token) => {
      try {
        await run(job.data);
      } catch (e) {
        // GitHub says when to come back. Waiting is not a failure, so it does not use up an attempt.
        if (e instanceof RateLimitError) {
          s.log.warn({ queue: name, job: job.id, until: e.retryAt }, 'waiting for the GitHub rate limit');
          await job.moveToDelayed(Math.max(e.retryAt.getTime(), Date.now() + 1000), token);
          throw new DelayedError();
        }
        // Nobody will have added a model by the next attempt.
        if (e instanceof NoModelError) throw Object.assign(new UnrecoverableError(e.message), { cause: e });
        throw e;
      }
    // Every attempt a restart interrupts counts as stalled, so allow for a few deployments.
    }, { connection: s.redis.duplicate(), prefix: 'patch', concurrency, lockDuration: 60_000, maxStalledCount: 3 });
    w.on('error', (e) => s.log.error({ err: e.message, queue: name }, 'worker error'));
    w.on('failed', (job, e) => {
      if (!job) return;
      const final = job.finishedOn !== undefined;
      s.log[final ? 'error' : 'warn']({ err: safeError(e), queue: name, job: job.id, attempt: job.attemptsMade, final }, 'job failed');
      failed(job.data, e, final).catch((x: unknown) => s.log.error({ err: safeError(x) }, 'could not record a failure'));
    });
    return w;
  });
  await s.queues.maintenance.upsertJobScheduler('tick', { every: tickMs }, { name: 'tick', opts: { removeOnComplete: true, removeOnFail: { count: 50 } } });

  return {
    /** Stops taking jobs and lets running ones finish. After `graceMs` they are left for another worker to pick up. */
    async close(graceMs = 90_000) {
      clearInterval(timer);
      let late: NodeJS.Timeout | undefined;
      const done = await Promise.race([Promise.all(workers.map((w) => w.close())).then(() => true), new Promise<false>((r) => (late = setTimeout(r, graceMs, false)))]);
      clearTimeout(late);
      if (!done) await Promise.all(workers.map((w) => w.close(true)));
      await endHeartbeat(s, id);
      return done;
    },
  };
}
