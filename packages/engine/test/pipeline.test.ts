import { type ChatEvent, EFFORTS } from '@patch/core';
import { aiCalls, chunks, conversations, eq, fileEdges, findings, fixes, messages, organizations, pullRequests, reviewLedger, repoAccess, repoFiles, repositories, reviews, symbols } from '@patch/db';
import { BASE_FILES, BROKEN_FILES } from '@patch/devstack/seed';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { answer, applyFix, createReview, fixForFinding, ReviewRefused, searchCode, sealToken, syncAccess } from '../src/index.ts';
import { harness } from './harness.ts';

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => void (h = await harness()));
afterAll(() => h.close());
const byId = async (id: string) => (await h.db.select().from(reviews).where(eq(reviews.id, id)))[0]!;
const findingsOf = (id: string) => h.db.select().from(findings).where(eq(findings.reviewId, id));
const latest = async () => (await h.db.select().from(reviews)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]!;

describe('repository intelligence', () => {
  it('indexes files, symbols, imports and vectors', async () => {
    await h.index();
    const repo = await h.repo();
    expect(repo).toMatchObject({ indexStatus: 'ready', indexError: null });
    expect(repo.indexStats).toMatchObject({ files: 5, reindexed: 5, truncated: false });
    expect(repo.indexStats!.embedded).toBe(repo.indexStats!.chunks);
    expect(repo.profile!.keyFiles).toContainEqual({ path: 'src/orders.ts', importedBy: 1 });
    expect(repo.profile!.dependencies.map((d) => d.name)).toEqual(['fastify', 'pg']);
    expect((await h.db.select().from(symbols)).map((s) => s.name)).toEqual(expect.arrayContaining(['findOrders', 'orderTotal', 'Order']));
  });
  it('only touches what changed', async () => {
    const before = await h.db.select().from(repoFiles);
    await h.sim.pushMain(h.world.orders, { ...BASE_FILES, 'src/server.ts': `${BASE_FILES['src/server.ts']}// v2\n`, 'src/new.ts': "import { query } from './db.js';\n" });
    await h.index();
    expect((await h.repo()).indexStats).toMatchObject({ files: 6, reindexed: 2 });
    const after = new Map((await h.db.select().from(repoFiles)).map((f) => [f.path, f.id]));
    expect(before.filter((f) => after.get(f.path) !== f.id).map((f) => f.path)).toEqual(['src/server.ts']);
    await h.sim.pushMain(h.world.orders, BASE_FILES);
    await h.index();
    expect((await h.repo()).indexStats).toMatchObject({ files: 5, reindexed: 1 });
    expect((await h.db.select().from(fileEdges)).filter((e) => e.toPath === 'src/db.ts')).toHaveLength(1);
  });
  it('finds code by symbol, by words and by meaning', async () => {
    const scope = { orgId: h.orgId, repoId: (await h.repo()).id };
    const hits = await searchCode(h.s, scope, 'where is orderTotal computed?');
    expect(hits[0]).toMatchObject({ path: 'src/orders.ts', via: 'symbol' });
    expect((await searchCode(h.s, scope, "parameterized'); drop table chunks; --")).some((x) => x.path === 'src/db.ts')).toBe(true);
    expect(await h.db.select().from(chunks)).not.toHaveLength(0);
  });
});

describe('reviews', () => {
  it('reviews a new pull request end to end', async () => {
    const pull = await h.sim.openPull(h.world.orders, h.world.dev, { title: 'Add discounts', head: 'discounts', files: BROKEN_FILES });
    const review = await latest();
    expect(review).toMatchObject({ status: 'queued', trigger: 'webhook', effort: 'standard' });
    expect(await h.s.queues.reviews.getJob(`rv-${review.id}`)).toBeTruthy();
    await h.run(review.id);

    const done = await byId(review.id);
    expect(done).toMatchObject({ status: 'completed', error: null, stage: null });
    const found = await findingsOf(review.id);
    expect(found.map((f) => [f.severity, f.path, f.startLine])).toEqual(expect.arrayContaining([['critical', 'src/orders.ts', 16], ['high', 'src/orders.ts', 23]]));
    expect(found).toHaveLength(2);
    // The simulator invents one finding per file. None may survive.
    expect(done.stats!.dropped.filter((d) => d.reason.includes('not in the file'))).toHaveLength(2);
    expect(done.stats!.contextFiles).toContain('src/db.ts');
    expect(pull.reviews).toHaveLength(1);
    expect(pull.comments.map((c) => c.line).sort()).toEqual([16, 23]);
    expect(pull.comments[0]!.body).toContain("```suggestion\n  return query('select * from orders where customer_id = $1', [customerId]);\n```");
    const calls = await h.db.select().from(aiCalls).where(eq(aiCalls.reviewId, review.id));
    expect(calls.every((c) => c.inputTokens! > 0 && c.estimatedCost === null)).toBe(true);
  });

  it('does not repeat comments, and resolves what was fixed', async () => {
    const pull = h.world.orders.pulls[0]!;
    const half = { ...BROKEN_FILES, 'src/orders.ts': BROKEN_FILES['src/orders.ts']!.replace('i <= items.length', 'i < items.length') };
    const first = await latest();
    await h.sim.pushTo(h.world.orders, pull, half);
    const review = await latest();
    expect(review.id).not.toBe(first.id);
    await h.run(review.id);
    expect(await findingsOf(review.id)).toMatchObject([{ repeated: true, severity: 'critical' }]);
    expect(pull.comments).toHaveLength(2);
    expect(pull.reviews[1]!.body).toContain('No new issues');
    expect((await findingsOf(first.id)).map((f) => [f.startLine, f.status]).sort()).toEqual([[16, 'open'], [23, 'resolved']]);
  });

  it('is safe to run twice', async () => {
    const r = await latest();
    await h.db.update(reviews).set({ status: 'running' }).where(eq(reviews.id, r.id));
    await h.run(r.id);
    expect(h.world.orders.pulls[0]!.reviews).toHaveLength(2);
    expect(await byId(r.id)).toMatchObject({ status: 'completed', githubReviewId: r.githubReviewId ?? expect.any(Number) });
  });

  it('gives each effort level a different pipeline', async () => {
    await h.db.update(organizations).set({ plan: 'team' });
    const [pull] = await h.db.select().from(pullRequests);
    const seen: Record<string, string[]> = {};
    for (const effort of EFFORTS) {
      const r = (await createReview(h.s, { pullId: pull!.id, effort, trigger: 'manual', userId: (await h.user({ id: 5000 + EFFORTS.indexOf(effort), login: effort })).id }))!;
      await h.run(r.id);
      expect(await byId(r.id)).toMatchObject({ status: 'completed', effort });
      seen[effort] = (await h.db.select().from(aiCalls).where(eq(aiCalls.reviewId, r.id))).map((c) => c.purpose).sort();
    }
    expect(seen.instant).toEqual(['review:generalist']);
    expect(seen.standard).toEqual(['review:generalist']);
    expect(seen.deep).toEqual(['review:architecture', 'review:correctness', 'review:security', 'search', 'verify']);
    expect(seen.max!.filter((p) => p.startsWith('review:'))).toHaveLength(6);
    expect(seen.max).toContain('verify');
  });

  it('refuses a second review of the same commit, and skips an outdated one', async () => {
    const [pull] = await h.db.select().from(pullRequests);
    const user = await h.user({ id: 6000, login: 'again' });
    const make = () => createReview(h.s, { pullId: pull!.id, trigger: 'manual', userId: user.id });
    const r = (await make())!;
    await expect(make()).rejects.toBeInstanceOf(ReviewRefused);
    await h.sim.pushTo(h.world.orders, h.world.orders.pulls[0]!, BROKEN_FILES);
    expect((await byId(r.id)).status).toBe('superseded');
    await h.run(r.id);
    expect((await byId(r.id)).status).toBe('superseded');
    await h.run((await latest()).id);
  });

  it('enforces the monthly quota and the plan', async () => {
    await h.db.update(organizations).set({ plan: 'free' });
    const [pull] = await h.db.select().from(pullRequests);
    // Ledger rows without a review: what remains after a repository is deleted. They still count.
    await h.db.insert(reviewLedger).values(Array.from({ length: 50 }, () => ({ orgId: h.orgId, reviewId: crypto.randomUUID() })));
    await expect(createReview(h.s, { pullId: pull!.id, trigger: 'manual', userId: (await h.user({ id: 6001, login: 'q' })).id })).rejects.toThrow(/used up/);
    await h.db.delete(reviewLedger);
    const r = (await createReview(h.s, { pullId: pull!.id, effort: 'max', trigger: 'manual', userId: (await h.user({ id: 6002, login: 'r' })).id }))!;
    expect(r.effort).toBe('standard');
    await h.run(r.id);
  });

  it('reads .patch.yml from the base branch only', async () => {
    const config = (exclude: string) => ({ '.patch.yml': `exclude: ["${exclude}"]\nreview:\n  effort: instant\n` });
    await h.sim.pushMain(h.world.orders, { ...BASE_FILES, ...config('docs/**') });
    await h.sim.openPull(h.world.orders, h.world.dev, { title: 'Sneaky', head: 'sneaky', files: { ...BROKEN_FILES, ...config('src/**') } });
    const r = await latest();
    expect(r.effort).toBe('instant');
    await h.run(r.id);
    expect(await findingsOf(r.id)).toHaveLength(2);
    await h.sim.pushMain(h.world.orders, BASE_FILES);
  });

  it('keeps secrets away from the model, the database and GitHub, and still reports them', async () => {
    const token = `ghp_${'Zx9Q'.repeat(9)}`;
    h.model.log.length = 0;
    const pull = await h.sim.openPull(h.world.orders, h.world.dev, { title: `Config ${token}`, body: token, head: 'secret', files: { ...BASE_FILES, 'src/config.ts': `export const token = '${token}';\n` } });
    const r = await latest();
    await h.run(r.id);
    const found = await findingsOf(r.id);
    expect(found).toMatchObject([{ source: 'secrets', severity: 'critical', startLine: 1 }]);
    expect(h.model.log.length).toBeGreaterThan(0);
    expect(JSON.stringify([h.model.log, found, pull.comments, pull.reviews])).not.toContain(token);
  });

  it('falls back to single comments when GitHub rejects one position', async () => {
    const pull = await h.sim.openPull(h.world.orders, h.world.dev, { title: 'Reject', head: 'reject', files: BROKEN_FILES });
    const review = await latest();
    const { RepoApi } = await import('@patch/github');
    const create = RepoApi.prototype.createReview;
    RepoApi.prototype.createReview = function (n, r) {
      return create.call(this, n, r.comments.length ? { ...r, comments: [...r.comments, { path: 'README.md', body: 'x', line: 999, side: 'RIGHT' }] } : r);
    };
    try {
      await h.run(review.id);
    } finally {
      RepoApi.prototype.createReview = create;
    }
    expect(pull.reviews).toHaveLength(1);
    expect(pull.comments).toHaveLength(2);
  });
});

describe('fixes', () => {
  const setup = async () => {
    const [f] = (await h.db.select().from(findings).innerJoin(reviews, eq(findings.reviewId, reviews.id)).innerJoin(pullRequests, eq(reviews.pullId, pullRequests.id)).where(eq(pullRequests.title, 'Reject'))).map((r) => r.findings).filter((x) => x.severity === 'critical');
    return { fix: await fixForFinding(h.s, f!.id), pull: h.world.orders.pulls.find((p) => p.title === 'Reject')!, user: await h.user({ id: 7000 + Math.floor(Math.random() * 1e6), login: 'fixer' }) };
  };
  it('opens a pull request from a new branch, once, and only for the approved version', async () => {
    const { fix, pull, user } = await setup();
    const p = { fixId: fix.id, userId: user.id, userLogin: 'fixer', mode: 'branch' as const, version: fix.version };
    await expect(applyFix(h.s, { ...p, version: 99 })).rejects.toThrow(/changed or was already handled/);
    const heads = new Map(h.world.orders.branches);
    const results = await Promise.allSettled([applyFix(h.s, p), applyFix(h.s, p)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const done = (await h.db.select().from(fixes).where(eq(fixes.id, fix.id)))[0]!;
    expect(done).toMatchObject({ status: 'applied', branch: expect.stringMatching(/^patch\/fix-/), approvedBy: user.id });
    for (const [name, sha] of heads) expect(h.world.orders.branches.get(name)).toBe(sha);
    const pr = h.world.orders.pulls.at(-1)!;
    expect(pr).toMatchObject({ baseRef: pull.headRef, headRef: done.branch });
    const changed = h.sim.commits.get(h.world.orders.branches.get(done.branch!)!)!;
    expect(changed['src/orders.ts']).toContain("query('select * from orders where customer_id = $1', [customerId])");
  });
  it('needs write permission for a branch, and can then post a suggestion instead', async () => {
    const { fix, pull, user } = await setup();
    await h.db.update(fixes).set({ status: 'proposed' }).where(eq(fixes.id, fix.id));
    await h.db.update(organizations).set({ permissions: { contents: 'read' } });
    const p = { fixId: fix.id, userId: user.id, userLogin: 'fixer', version: fix.version };
    await expect(applyFix(h.s, { ...p, mode: 'branch' })).rejects.toThrow(/Contents: write/);
    await applyFix(h.s, { ...p, mode: 'suggestion' });
    expect(pull.comments.at(-1)!.body).toContain('```suggestion');
    await h.db.update(organizations).set({ permissions: { contents: 'write' } });
  });
  it('refuses when the code moved on', async () => {
    const { fix, pull, user } = await setup();
    await h.db.update(fixes).set({ status: 'proposed' }).where(eq(fixes.id, fix.id));
    await h.sim.pushTo(h.world.orders, pull, BASE_FILES, false);
    await expect(applyFix(h.s, { fixId: fix.id, userId: user.id, userLogin: 'f', mode: 'branch', version: fix.version })).rejects.toThrow(/differs/);
    expect((await h.db.select().from(fixes).where(eq(fixes.id, fix.id)))[0]!.status).toBe('failed');
  });
});

it('chat streams an answer with sources, checks citations and only proposes edits', async () => {
  await h.index();
  const user = await h.user({ id: 8000, login: 'chatter' });
  const [c] = await h.db.insert(conversations).values({ repoId: (await h.repo()).id, userId: user.id, title: 'New' }).returning();
  const events: ChatEvent[] = [];
  await answer(h.s, { conversationId: c!.id, content: 'Please change orderTotal', signal: AbortSignal.timeout(20_000), emit: (e) => events.push(e) });
  expect(events[0]).toMatchObject({ type: 'sources', sources: expect.arrayContaining([expect.objectContaining({ path: 'src/orders.ts' })]) });
  expect(events.filter((e) => e.type === 'delta').length).toBeGreaterThan(2);
  const done = events.at(-1) as Extract<ChatEvent, { type: 'done' }>;
  expect(done.content).toContain('`src/nowhere.ts:12 (not found in the index)`');
  expect(done.content).toContain(`[[fix:${done.fixIds[0]}]]`);
  expect((await h.db.select().from(fixes).where(eq(fixes.id, done.fixIds[0]!)))[0]).toMatchObject({ status: 'proposed', approvedBy: null });
  expect(await h.db.select().from(messages).where(eq(messages.conversationId, c!.id))).toHaveLength(2);
});

describe('access', () => {
  const signIn = async (a: { id: number; login: string }) => {
    const user = await h.user(a);
    // The simulator issues tokens through OAuth. This takes the same path without the browser.
    const res = await fetch(`${h.sim.url}/login/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ user: String(a.id), state: 's', redirect_uri: 'http://x/cb', code_challenge: 'uU0nuZNNPgilLlLX2n2r-sSE7-N6U4DukIj3rOLvzek' }) });
    const token = await h.s.github.exchangeCode(new URL(res.headers.get('location')!).searchParams.get('code')!, 'hello world', 'http://x/cb');
    return { ...user, githubToken: sealToken(h.s, user.id, token) };
  };
  it('shows a user only what GitHub shows them', async () => {
    const [dev, mate] = [await signIn(h.world.dev), await signIn(h.world.teammate)];
    expect(await syncAccess(h.s, dev)).toBe(true);
    expect(await syncAccess(h.s, mate)).toBe(true);
    const repos = async (id: string) => (await h.db.select({ n: repositories.fullName }).from(repoAccess).innerJoin(repositories, eq(repoAccess.repoId, repositories.id)).where(eq(repoAccess.userId, id))).map((r) => r.n).sort();
    expect(await repos(dev.id)).toEqual(['acme/orders', 'acme/vault']);
    expect(await repos(mate.id)).toEqual(['acme/orders']);
    const { memberships } = await import('@patch/db');
    expect(Object.fromEntries((await h.db.select().from(memberships)).map((m) => [m.userId, m.role]))).toEqual({ [dev.id]: 'owner', [mate.id]: 'member' });
    h.sim.revoke(h.world.teammate);
    expect(await syncAccess(h.s, mate)).toBe(false);
  });
  it('deletes repository data when the app is uninstalled', async () => {
    await h.sim.deliverInstallation(h.installation, h.world.dev, 'deleted');
    for (const t of [repositories, reviews, findings, repoFiles, chunks]) expect(await h.db.select().from(t)).toHaveLength(0);
    expect((await h.db.select().from(organizations))[0]!.installationId).toBeNull();
  });
});
