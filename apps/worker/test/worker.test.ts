import { aiProviders, conversations, eq, healthChecks, organizations, pullRequests, repositories, reviewLedger, reviews, webhookDeliveries } from '@patch/db';
import { BROKEN_FILES } from '@patch/devstack/seed';
import { workers } from '@patch/engine';
import { RateLimitError, RepoApi } from '@patch/github';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { harness } from '../../../packages/engine/test/harness.ts';
import { recover, retention } from '../src/maintenance.ts';
import { startWorker } from '../src/worker.ts';

let h: Awaited<ReturnType<typeof harness>>, w: Awaited<ReturnType<typeof startWorker>>;
beforeAll(async () => {
  h = await harness();
  w = await startWorker(h.s, { tickMs: 1500 });
});
afterAll(async () => { await w.close(); await h.close(); });
const all = () => h.db.select().from(reviews).orderBy(reviews.createdAt);
const until = (fn: () => Promise<void>) => vi.waitFor(fn, { timeout: 12_000, interval: 50 });

it('reports itself and samples health', async () => {
  expect(await workers(h.s)).toMatchObject([{ pid: process.pid }]);
  await until(async () => expect((await h.db.select().from(healthChecks)).map((c) => c.component)).toEqual(expect.arrayContaining(['database', 'redis', 'worker', 'github'])));
});

it('turns a pull request into a published review, and waits out a rate limit without failing', async () => {
  const spy = vi.spyOn(RepoApi.prototype, 'pullFiles').mockRejectedValueOnce(new RateLimitError(new Date(Date.now() + 1200)));
  const pull = await h.sim.openPull(h.world.orders, h.world.dev, { title: 'One', head: 'one', files: BROKEN_FILES });
  await until(async () => expect(await all()).toMatchObject([{ status: 'completed' }]));
  expect(spy.mock.calls.length).toBeGreaterThan(1);
  spy.mockRestore();
  expect(pull.comments).toHaveLength(2);
  expect((await h.s.queues.reviews.getJob(`rv-${(await all())[0]!.id}`))!.attemptsMade).toBe(1);
});

it('marks a review failed at once when retrying cannot help', async () => {
  await h.db.update(aiProviders).set({ enabled: false });
  await h.sim.openPull(h.world.orders, h.world.dev, { title: 'Two', head: 'two', files: BROKEN_FILES });
  await until(async () => expect((await all())[1]).toMatchObject({ status: 'failed', error: expect.stringContaining('No AI model'), stage: null }));
  await h.db.update(aiProviders).set({ enabled: true });
});

it('recovers stored work whose job was lost', async () => {
  const lost = (await all())[1]!;
  await (await h.s.queues.reviews.getJob(`rv-${lost.id}`))!.remove();
  await h.db.update(reviews).set({ status: 'queued', error: null, finishedAt: null }).where(eq(reviews.id, lost.id));
  await h.db.insert(webhookDeliveries).values({ id: 'lost', source: 'github', event: 'push', payload: { ref: 'refs/heads/x' } });
  await recover(h.s, -1000);
  await until(async () => {
    expect((await all())[1]!.status).toBe('completed');
    expect((await h.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, 'lost')))[0]).toMatchObject({ status: 'ignored', payload: null });
  });
});

it('deletes data past its retention, and nothing else', async () => {
  const [a, b] = await all();
  const old = new Date(Date.now() - 40 * 86_400_000);
  await h.db.update(organizations).set({ retentionDays: 30 });
  await h.db.update(reviews).set({ createdAt: old }).where(eq(reviews.id, a!.id));
  await h.db.update(pullRequests).set({ state: 'merged', updatedAt: old }).where(eq(pullRequests.id, a!.pullId));
  const u = await h.user({ id: 1, login: 'u' });
  const [repo] = await h.db.select().from(repositories);
  await h.db.insert(conversations).values([{ repoId: repo!.id, userId: u.id, title: 'old', updatedAt: old }, { repoId: repo!.id, userId: u.id, title: 'new' }]);
  await retention(h.s);
  expect((await all()).map((r) => r.id)).toEqual([b!.id]);
  expect((await h.db.select().from(pullRequests)).map((p) => p.id)).toEqual([b!.pullId]);
  expect((await h.db.select().from(conversations)).map((c) => c.title)).toEqual(['new']);
  expect(await h.db.select().from(reviewLedger)).toHaveLength(2);
});
