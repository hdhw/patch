import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hmacHex } from '@patch/core';
import { aiModels, aiProviders, eq, findings, fixes, healthChecks, memberships, organizations, pullRequests, repositories, reviews, users } from '@patch/db';
import { BROKEN_FILES } from '@patch/devstack/seed';
import { applyDelivery, heartbeat, runReview, syncAccess } from '@patch/engine';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { harness } from '../../../packages/engine/test/harness.ts';
import { buildApp } from '../src/app.ts';
import { safePath } from '../src/auth.ts';

const ORIGIN = 'http://localhost:3000';
type Json = Record<string, any>;
let h: Awaited<ReturnType<typeof harness>>, app: FastifyInstance, stripe: ReturnType<typeof createServer>;
const subscription = { id: 'sub_1', status: 'active', customer: 'cus_1', metadata: {} as Json, items: { data: [{ price: { id: 'price_team' } }] } };

beforeAll(async () => {
  stripe = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(req.url!.includes('/subscriptions/') ? subscription : { url: 'https://stripe.test/pay' }));
  });
  await new Promise<void>((r) => stripe.listen(0, '127.0.0.1', r));
  h = await harness({ STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_PRICE_TEAM: 'price_team', STRIPE_PRICE_SCALE: 'price_scale', STRIPE_API_URL: `http://127.0.0.1:${(stripe.address() as AddressInfo).port}` });
  h.s.env.PATCH_ADMIN_GITHUB_IDS.push(h.world.dev.id);
  app = await buildApp(h.s);
  // Events take the real path: signed request, stored delivery, then the worker's handler.
  h.sim.deliver = async (event, payload, o = {}) => {
    const id = o.id ?? crypto.randomUUID();
    const res = await github(event, payload, id);
    await applyDelivery(h.s, id);
    return new Response(res.body, { status: res.statusCode });
  };
});
afterAll(async () => { await app.close(); await h.close(); stripe.close(); });
beforeEach(async () => { const k = await h.s.redis.keys('patch:rl:*'); if (k.length) await h.s.redis.del(k); });

const github = (event: string, payload: unknown, id: string, secret = h.s.env.GITHUB_WEBHOOK_SECRET) => {
  const body = JSON.stringify(payload);
  return app.inject({ method: 'POST', url: '/webhooks/github', payload: body, headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': id, 'x-hub-signature-256': `sha256=${hmacHex(secret, body)}` } });
};

/** Signs in through the real OAuth redirects. */
async function signIn(user: { id: number }, returnTo = '/app') {
  const start = await app.inject({ url: `/api/auth/github?returnTo=${encodeURIComponent(returnTo)}` });
  const q = new URL(start.headers.location!).searchParams;
  const res = await fetch(`${h.sim.url}/login/oauth/authorize`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ user: String(user.id), state: q.get('state')!, redirect_uri: q.get('redirect_uri')!, code_challenge: q.get('code_challenge')! }) });
  const back = new URL(res.headers.get('location')!);
  const flow = start.cookies.find((c) => c.name === 'patch_flow')!;
  const done = await app.inject({ url: back.pathname + back.search, cookies: { patch_flow: flow.value } });
  const cookie = done.cookies.find((c) => c.name === 'patch')?.value;
  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown) => {
    const r = await app.inject({ method, url: `/api${url}`, cookies: { patch: cookie! }, ...(method === 'GET' ? {} : { headers: { origin: ORIGIN } }), ...(body === undefined ? {} : { payload: body as object }) });
    return { status: r.statusCode, body: (r.headers['content-type']?.includes('json') ? r.json() : r.body) as Json, headers: r.headers };
  };
  return { done, cookie, call };
}
let dev: Awaited<ReturnType<typeof signIn>>, mate: typeof dev, stranger: typeof dev;

describe('sign-in', () => {
  it('creates a session and mirrors GitHub access', async () => {
    dev = await signIn(h.world.dev, '/app/acme/pulls');
    expect(dev.done.headers.location).toBe('/app/acme/pulls');
    expect(dev.done.cookies.find((c) => c.name === 'patch')).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect((await dev.call('GET', '/me')).body).toMatchObject({ user: { login: 'dev', isAdmin: true }, orgs: [{ login: 'acme', role: 'owner', connected: true }] });
    mate = await signIn(h.world.teammate);
    expect((await mate.call('GET', '/me')).body).toMatchObject({ user: { isAdmin: false }, orgs: [{ login: 'acme', role: 'member' }] });
    stranger = await signIn(h.sim.account('stranger'));
    expect((await stranger.call('GET', '/me')).body.orgs).toEqual([]);
    const [u] = await h.db.select().from(users).where(eq(users.login, 'dev'));
    expect(u!.githubToken).not.toContain('sim_');
  });
  it('refuses a callback without the matching browser cookie', async () => {
    expect((await app.inject({ url: '/api/auth/github/callback?code=x&state=y' })).headers.location).toBe('/signin?error=expired');
  });
  it('never redirects off the site', () => {
    expect(['//evil.test', '/\\evil.test', 'https://evil.test', '/a\nb', undefined].map(safePath)).toEqual(Array(5).fill('/app'));
    expect(safePath('/app/acme?x=1')).toBe('/app/acme?x=1');
  });
  it('needs a session on every private route', async () => {
    const src = new URL('../src/', import.meta.url);
    const routes = readdirSync(src).flatMap((f) => [...readFileSync(new URL(f, src), 'utf8').matchAll(/app\.(get|post|put|patch|delete)\([`'](\$\{prefix\}|\/api)(\/[^`']*)[`']/g)].flatMap((m) => (m[2] === '/api' ? ['/api'] : ['/api/admin', '/api/orgs/acme']).map((p) => [m[1]!.toUpperCase(), p + m[3]!] as const)));
    expect(routes.length).toBeGreaterThan(60);
    const open = ['/api/config', '/api/status', '/api/auth/github', '/api/auth/github/callback', '/api/auth/logout', '/api/install/callback'];
    for (const [method, url] of routes.filter(([, u]) => !open.includes(u))) {
      const r = await app.inject({ method: method as 'GET', url: url.replaceAll(/:(id|org|queue)/g, crypto.randomUUID()), headers: { origin: ORIGIN } });
      expect([401, 404], `${method} ${url} answered ${r.statusCode}`).toContain(r.statusCode);
    }
  });
  it('refuses cross-site requests', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/me/sync', cookies: { patch: dev.cookie! }, headers: { origin: 'https://evil.test' } });
    expect(r.statusCode).toBe(403);
  });
});

describe('webhooks', () => {
  it('checks signatures and removes duplicates', async () => {
    expect((await github('push', {}, 'a', 'wrong')).statusCode).toBe(401);
    expect((await github('star', {}, 'b')).json()).toEqual({ ignored: true });
    expect((await github('push', {}, 'c')).json()).toEqual({ accepted: true, duplicate: false });
    expect((await github('push', {}, 'c')).json()).toEqual({ accepted: true, duplicate: true });
  });
});

describe('a pull request, start to finish', () => {
  let reviewId: string, ids: Record<string, string>;
  it('is reviewed and shown', async () => {
    await h.sim.openPull(h.world.orders, h.world.dev, { title: 'Add discounts', head: 'discounts', files: BROKEN_FILES });
    const list = (await mate.call('GET', '/orgs/acme/pulls')).body;
    expect(list.items).toMatchObject([{ title: 'Add discounts', reviewStatus: 'queued', reviewCurrent: true }]);
    reviewId = list.items[0].reviewId;
    await runReview(h.s, reviewId);
    const { body } = await mate.call('GET', `/reviews/${reviewId}`);
    expect(body).toMatchObject({ status: 'completed', repo: { fullName: 'acme/orders' }, findings: [{ severity: 'critical', fix: null }, { severity: 'high' }] });
    expect(body.calls[0]).toMatchObject({ purpose: 'review:generalist', estimatedCost: null });
    const files = (await mate.call('GET', `/reviews/${reviewId}/files`)).body.files;
    expect(files.map((f: Json) => f.path)).toEqual(['src/discounts.ts', 'src/orders.ts']);
    ids = { finding: body.findings[0].id, repo: body.repo.id, pull: body.pull.id, high: body.findings[1].id };
  });
  it('feeds the lists and the overview', async () => {
    const o = (await dev.call('GET', '/orgs/acme/overview')).body;
    expect(o).toMatchObject({ completed: 1, completedPrior: 0, openBySeverity: { critical: 1, high: 1 }, quota: { used: 1, limit: 50 }, repositories: { total: 2 } });
    expect(o.days).toHaveLength(30);
    expect(o.days.at(-1)).toMatchObject({ completed: 1 });
    expect((await dev.call('GET', '/orgs/acme/usage?days=7')).body).toMatchObject({ byEffort: [{ effort: 'standard', reviews: 1, tokens: expect.any(Number) }], byModel: expect.arrayContaining([expect.objectContaining({ cost: null })]) });
    expect((await dev.call('GET', '/orgs/acme/usage?days=7')).body.byEffort[0].tokens).toBeGreaterThan(0);
    expect((await dev.call('GET', '/orgs/acme/findings?category=security')).body).toMatchObject({ items: [{ severity: 'critical' }], open: { critical: 1 } });
    expect((await mate.call('GET', '/orgs/acme/repos')).body).toMatchObject([{ fullName: 'acme/orders', openFindings: 2, openPulls: 1, lastReviewAt: expect.any(String) }]);
    expect((await dev.call('GET', '/orgs/acme/repos')).body).toHaveLength(2);
    expect((await dev.call('GET', '/orgs/acme/reviews?effort=deep')).body.items).toEqual([]);
  });
  it('hides everything from people without access', async () => {
    for (const url of ['/orgs/acme', '/orgs/acme/overview', '/orgs/acme/usage', '/orgs/acme/pulls', '/orgs/acme/findings', '/orgs/acme/members', '/orgs/acme/billing', '/orgs/acme/ai', `/repos/${ids.repo}`, `/repos/${ids.repo}/intelligence`, `/repos/${ids.repo}/search?q=query`, `/repos/${ids.repo}/conversations`, `/reviews/${reviewId}`, `/reviews/${reviewId}/files`])
      expect((await stranger.call('GET', url)).status, url).toBe(404);
    for (const [m, url, b] of [['POST', `/pulls/${ids.pull}/reviews`, {}], ['POST', `/reviews/${reviewId}/cancel`, {}], ['PATCH', `/findings/${ids.finding}`, { status: 'dismissed' }], ['POST', `/findings/${ids.finding}/fix`, {}], ['DELETE', `/repos/${ids.repo}`, undefined]] as const)
      expect((await stranger.call(m, url, b)).status, url).toBe(404);
    // A member who cannot read one repository on GitHub does not learn that it exists.
    const [vault] = await h.db.select().from(repositories).where(eq(repositories.fullName, 'acme/vault'));
    expect((await mate.call('GET', `/repos/${vault!.id}`)).status).toBe(404);
    expect((await dev.call('GET', `/repos/${vault!.id}`)).status).toBe(200);
  });
  it('enforces roles on the server', async () => {
    expect((await mate.call('PATCH', `/repos/${ids.repo}`, { settings: { effort: 'instant' } })).status).toBe(403);
    expect((await mate.call('DELETE', '/orgs/acme/installation')).status).toBe(403);
    expect((await mate.call('GET', '/orgs/acme/ai')).status).toBe(403);
    expect((await mate.call('POST', '/orgs/acme/billing/checkout', { plan: 'team' })).status).toBe(403);
    for (const p of ['overview', 'users', 'orgs', 'queues', 'usage', 'settings', 'audit', 'health', 'ai']) expect((await mate.call('GET', `/admin/${p}`)).status, p).toBe(404);
    expect((await dev.call('PATCH', `/repos/${ids.repo}`, { settings: { minSeverity: 'medium' } })).status).toBe(200);
    expect((await dev.call('GET', `/repos/${ids.repo}`)).body).toMatchObject({ settings: { minSeverity: 'medium', effort: 'standard' }, config: { present: false } });
  });
  it('lets a person approve, edit and apply a fix', async () => {
    const fix = (await mate.call('POST', `/findings/${ids.finding}/fix`)).body;
    expect(fix).toMatchObject({ status: 'proposed', version: 1, path: 'src/orders.ts' });
    const edited = (await mate.call('PATCH', `/fixes/${fix.id}`, { version: 1, replacement: `${fix.replacement} // checked` })).body;
    expect(edited.version).toBe(2);
    expect((await dev.call('PATCH', `/fixes/${fix.id}`, { version: 1, replacement: 'x' })).status).toBe(409);
    // The app could push, but this person cannot, so Patch must not do it for them.
    expect((await mate.call('POST', `/fixes/${fix.id}/apply`, { mode: 'branch', version: 2 })).status).toBe(403);
    expect((await dev.call('POST', `/fixes/${fix.id}/apply`, { mode: 'branch', version: 1 })).status).toBe(422);
    const applied = await dev.call('POST', `/fixes/${fix.id}/apply`, { mode: 'branch', version: 2 });
    expect(applied.body).toMatchObject({ status: 'applied', branch: expect.stringMatching(/^patch\/fix-/) });
    expect((await dev.call('POST', `/fixes/${fix.id}/reject`)).status).toBe(409);
  });
  it('changes a finding', async () => {
    await mate.call('PATCH', `/findings/${ids.high}`, { status: 'dismissed', note: 'Intended' });
    expect((await h.db.select().from(findings).where(eq(findings.id, ids.high!)))[0]).toMatchObject({ status: 'dismissed', statusNote: 'Intended' });
  });
  it('runs, refuses and cancels a manual review', async () => {
    const r = await mate.call('POST', `/pulls/${ids.pull}/reviews`, { effort: 'instant' });
    expect(r.body).toMatchObject({ effort: 'instant' });
    expect(await mate.call('POST', `/pulls/${ids.pull}/reviews`, {})).toMatchObject({ status: 409 });
    expect((await mate.call('POST', `/reviews/${r.body.id}/cancel`)).status).toBe(200);
    expect((await mate.call('GET', `/reviews/${r.body.id}`)).body).toMatchObject({ status: 'cancelled', error: 'Cancelled by teammate' });
    expect((await mate.call('POST', `/repos/${ids.repo}/pulls/sync`)).body.count).toBeGreaterThanOrEqual(2);
  });
  it('streams chat, privately', async () => {
    await h.index();
    const c = (await mate.call('POST', `/repos/${ids.repo}/conversations`, {})).body;
    const res = await mate.call('POST', `/conversations/${c.id}/messages`, { content: 'Please change orderTotal' });
    expect(res.headers['content-type']).toContain('text/event-stream');
    const events = String(res.body).split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)) as Json);
    expect(events[0]!.type).toBe('sources');
    expect(events.at(-1)!.type).toBe('done');
    expect((await mate.call('GET', `/conversations/${c.id}`)).body).toMatchObject({ messages: [{ role: 'user' }, { role: 'assistant' }], fixes: [{ status: 'proposed' }] });
    const [edit] = await h.db.select().from(fixes).where(eq(fixes.conversationId, c.id));
    expect((await dev.call('GET', `/conversations/${c.id}`)).status).toBe(404);
    expect((await dev.call('POST', `/fixes/${edit!.id}/apply`, { mode: 'branch', version: 1 })).status).toBe(404);
  });
  it('answers questions about the index', async () => {
    expect((await mate.call('GET', `/repos/${ids.repo}/intelligence`)).body).toMatchObject({ indexStatus: 'ready', edges: expect.arrayContaining([{ from: 'src/orders.ts', to: 'src/db.ts' }]), history: [{ path: 'src/orders.ts', total: 2 }] });
    expect((await mate.call('GET', `/repos/${ids.repo}/search?q=orderTotal`)).body[0]).toMatchObject({ path: 'src/orders.ts' });
    expect((await mate.call('GET', `/repos/${ids.repo}/file?path=src/db.ts`)).body).toMatchObject({ importedBy: ['src/orders.ts'], language: 'TypeScript' });
  });
});

describe('AI providers', () => {
  it('keeps keys secret and bound to their server', async () => {
    expect((await dev.call('POST', '/orgs/acme/providers', { kind: 'custom', name: 'X', baseUrl: 'http://10.0.0.1', apiKey: 'k' })).status).toBe(400);
    expect((await dev.call('POST', '/orgs/acme/providers', { kind: 'custom', name: 'X', baseUrl: 'https://a.test', allowPrivateNetwork: true })).status).toBe(400);
    const { id } = (await dev.call('POST', '/orgs/acme/providers', { kind: 'openai', name: 'Ours', apiKey: 'sk-very-secret-1234' })).body;
    const ai = await dev.call('GET', '/orgs/acme/ai');
    expect(ai.body.providers).toMatchObject([{ id, hasKey: true, keyHint: '1234', baseUrl: 'https://api.openai.com/v1' }]);
    expect(ai.body.effective.find((e: Json) => e.purpose === 'deep')).toMatchObject({ source: 'platform', models: ['patch-dev-simulator'] });
    expect(JSON.stringify(ai.body)).not.toContain('very-secret');
    expect((await h.db.select().from(aiProviders).where(eq(aiProviders.id, id)))[0]!.apiKey).not.toContain('very-secret');
    expect((await dev.call('PATCH', `/orgs/acme/providers/${id}`, { baseUrl: 'https://evil.test' })).body.error.code).toBe('key_required');
    expect((await dev.call('PATCH', `/orgs/acme/providers/${id}`, { maxConcurrency: 3 })).status).toBe(200);
    const m = (await dev.call('POST', `/orgs/acme/providers/${id}/models`, { model: 'gpt-x', kind: 'chat', inputPrice: 1, outputPrice: 2 })).body;
    expect((await dev.call('PUT', '/orgs/acme/routes', { purpose: 'deep', modelIds: [m.id], contextBudget: 50_000 })).status).toBe(200);
    expect((await dev.call('PUT', '/orgs/acme/routes', { purpose: 'embedding', modelIds: [m.id] })).status).toBe(400);
    const [platform] = await h.db.select().from(aiModels).where(eq(aiModels.model, 'patch-dev-simulator'));
    expect((await dev.call('PUT', '/orgs/acme/routes', { purpose: 'deep', modelIds: [platform!.id] })).status).toBe(400);
    expect((await dev.call('PATCH', `/orgs/acme/models/${platform!.id}`, { enabled: false })).status).toBe(404);
    expect((await dev.call('DELETE', `/orgs/acme/providers/${id}`)).status).toBe(200);
  });
  it('makes an organization bring its own model unless the administrator shares', async () => {
    const settings = (await dev.call('GET', '/admin/settings')).body;
    expect((await mate.call('GET', '/orgs/acme')).body.hasModel).toBe(true);
    await dev.call('PUT', '/admin/settings', { ...settings, flags: { ...settings.flags, sharedModels: false } });
    expect((await mate.call('GET', '/orgs/acme')).body.hasModel).toBe(false);
    expect((await dev.call('GET', '/orgs/acme/ai')).body.effective.every((e: Json) => e.source === 'none')).toBe(true);
    const { id } = (await dev.call('POST', '/orgs/acme/providers', { kind: 'openai', name: 'Ours', apiKey: 'sk-very-secret-1234' })).body;
    await dev.call('POST', `/orgs/acme/providers/${id}/models`, { model: 'gpt-x', kind: 'chat' });
    expect((await mate.call('GET', '/orgs/acme')).body.hasModel).toBe(true);
    await dev.call('DELETE', `/orgs/acme/providers/${id}`);
    await dev.call('PUT', '/admin/settings', settings);
  });
  it('tests a connection for real', async () => {
    const { providers } = (await dev.call('GET', '/admin/ai')).body;
    expect((await dev.call('POST', `/admin/providers/${providers[0].id}/test`)).body).toMatchObject({ ok: true, models: expect.arrayContaining(['patch-dev-simulator']) });
    const bad = (await dev.call('POST', '/admin/providers', { kind: 'custom', name: 'Local', baseUrl: 'http://127.0.0.1:9' })).body;
    expect((await dev.call('POST', `/admin/providers/${bad.id}/test`)).body).toMatchObject({ ok: false, error: expect.any(String) });
    await dev.call('DELETE', `/admin/providers/${bad.id}`);
  });
});

describe('billing', () => {
  const event = (t = Math.floor(Date.now() / 1000), secret = 'whsec_test') => {
    const body = JSON.stringify({ type: 'customer.subscription.updated', data: { object: { id: subscription.id } } });
    return app.inject({ method: 'POST', url: '/webhooks/stripe', payload: body, headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${hmacHex(secret, `${t}.${body}`)}` } });
  };
  const plan = async () => (await h.db.select().from(organizations))[0]!;
  it('follows the subscription in Stripe', async () => {
    expect((await dev.call('POST', '/orgs/acme/billing/checkout', { plan: 'team' })).body.url).toBe('https://stripe.test/pay');
    expect((await event(undefined, 'wrong')).statusCode).toBe(400);
    expect((await event(1000)).statusCode).toBe(400);
    subscription.metadata.org_id = h.orgId;
    expect((await event()).statusCode).toBe(200);
    await event();
    expect(await plan()).toMatchObject({ plan: 'team', stripeSubscriptionId: 'sub_1' });
    expect((await dev.call('POST', '/orgs/acme/billing/checkout', { plan: 'scale' })).status).toBe(409);
    expect((await dev.call('POST', '/orgs/acme/billing/portal')).status).toBe(200);
    subscription.status = 'canceled';
    await event();
    expect(await plan()).toMatchObject({ plan: 'free', stripeSubscriptionId: null });
  });
});

describe('members', () => {
  it('keeps an owner, and keeps a removed member out', async () => {
    const list = (await dev.call('GET', '/orgs/acme/members')).body as unknown as Json[];
    const id = (login: string) => list.find((m) => m.login === login)!.userId as string;
    expect((await dev.call('PATCH', '/orgs/acme/members', { userId: id('dev'), role: 'member' })).body.error.code).toBe('last_owner');
    expect((await dev.call('DELETE', '/orgs/acme/members', { userId: id('dev') })).status).toBe(409);
    expect((await dev.call('PATCH', '/orgs/acme/members', { userId: id('teammate'), role: 'admin' })).status).toBe(200);
    expect((await mate.call('DELETE', '/orgs/acme/members', { userId: id('dev') })).status).toBe(403);
    expect((await dev.call('DELETE', '/orgs/acme/members', { userId: id('teammate') })).status).toBe(200);
    const [u] = await h.db.select().from(users).where(eq(users.login, 'teammate'));
    await syncAccess(h.s, u!);
    expect((await mate.call('GET', '/orgs/acme')).status).toBe(404);
    expect((await dev.call('GET', '/orgs/acme/audit')).body.items[0]).toMatchObject({ action: 'member.removed', actor: 'dev' });
    await h.db.update(memberships).set({ removed: false, role: 'member' }).where(eq(memberships.userId, u!.id));
  });
});

describe('administration', () => {
  it('shows queues and retries a failed job', async () => {
    const [r] = await h.db.select().from(reviews).where(eq(reviews.status, 'cancelled'));
    await h.db.update(reviews).set({ status: 'failed' }).where(eq(reviews.id, r!.id));
    const { Worker } = await import('bullmq');
    const health = (await dev.call('GET', '/admin/overview')).body;
    expect(health.queues.map((q: Json) => q.name)).toEqual(['webhooks', 'reviews', 'index', 'maintenance']);
    const failed = await h.s.queues.reviews.add('review', { id: r!.id }, { jobId: 'fails', attempts: 1 });
    const w = new Worker('reviews', async (j) => { if (j.id === 'fails') throw new Error('boom'); }, { connection: { url: h.s.env.REDIS_URL, maxRetriesPerRequest: null }, prefix: 'patch' });
    await new Promise<void>((ok) => w.on('failed', (j) => void (j?.id === failed.id && ok())));
    await w.close();
    expect((await dev.call('GET', '/admin/queues/reviews/jobs')).body.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'fails', error: 'boom' })]));
    expect((await dev.call('POST', '/admin/queues/reviews/jobs/fails/retry')).status).toBe(200);
    expect((await h.db.select().from(reviews).where(eq(reviews.id, r!.id)))[0]!.status).toBe('queued');
    expect((await dev.call('POST', '/admin/queues/reviews/jobs/fails/retry')).status).toBe(409);
  });
  it('applies flags at once and limits requests', async () => {
    const settings = (await dev.call('GET', '/admin/settings')).body;
    await dev.call('PUT', '/admin/settings', { ...settings, flags: { ...settings.flags, reviews: false, signups: false }, rateLimits: { ...settings.rateLimits, apiPerMinute: 10 } });
    const [p] = await h.db.select().from(pullRequests);
    expect((await dev.call('POST', `/pulls/${p!.id}/reviews`, {})).body.error.code).toBe('paused');
    expect((await signIn(h.sim.account('late'))).done.headers.location).toBe('/signin?error=signups_closed');
    let last;
    for (let i = 0; i < 12; i++) last = await mate.call('GET', '/me');
    expect(last).toMatchObject({ status: 429, headers: { 'retry-after': expect.any(String) } });
    await h.s.redis.del(await h.s.redis.keys('patch:rl:*'));
    await dev.call('PUT', '/admin/settings', settings);
  });
  it('manages people and organizations', async () => {
    const people = (await dev.call('GET', '/admin/users')).body.items as Json[];
    const id = (l: string) => people.find((u) => u.login === l)!.id as string;
    expect((await dev.call('PATCH', `/admin/users/${id('dev')}`, { isAdmin: false })).status).toBe(409);
    expect((await dev.call('PATCH', `/admin/users/${id('stranger')}`, { suspended: true })).status).toBe(200);
    expect((await stranger.call('GET', '/me')).status).toBe(401);
    const [org] = (await dev.call('GET', '/admin/orgs')).body.items as Json[];
    expect(org).toMatchObject({ login: 'acme', repositories: 2, members: 2 });
    await dev.call('PATCH', `/admin/orgs/${org!.id}`, { suspended: true });
    expect((await mate.call('GET', '/orgs/acme')).body.error.code).toBe('org_suspended');
    await dev.call('PATCH', `/admin/orgs/${org!.id}`, { suspended: false });
    expect((await dev.call('GET', '/admin/usage')).body.byOrg[0]).toMatchObject({ org: 'acme' });
  });
  it('measures health and publishes status', async () => {
    await heartbeat(h.s, { id: 'w1', host: 'x', pid: 1, startedAt: new Date().toISOString(), concurrency: 1, memoryMb: 1 });
    await h.db.insert(healthChecks).values([{ component: 'database', ok: true, latencyMs: 1 }, { component: 'database', ok: false, checkedAt: new Date(Date.now() - 1000) }]);
    const status = (await app.inject({ url: '/api/status' })).json() as Json;
    expect(status.components.map((c: Json) => [c.component, c.ok])).toEqual([['database', true], ['redis', true], ['worker', true], ['github', true]]);
    expect(status.components[0].history.at(-1).uptime).toBe(0.5);
    expect(status.components[0].history[0].uptime).toBeNull();
    expect((await app.inject({ url: '/readyz' })).statusCode).toBe(200);
  });
});

it('disconnecting deletes the data but not the quota, and uninstalling removes everything', async () => {
  const [repo] = await h.db.select().from(repositories).where(eq(repositories.fullName, 'acme/orders'));
  const before = (await dev.call('GET', '/orgs/acme/billing')).body.used;
  expect(before).toBeGreaterThan(0);
  await dev.call('DELETE', `/repos/${repo!.id}`);
  for (const t of [reviews, findings, pullRequests]) expect(await h.db.select().from(t)).toHaveLength(0);
  expect((await dev.call('GET', '/orgs/acme/billing')).body.used).toBeGreaterThanOrEqual(before);
  expect((await dev.call('PATCH', `/repos/${repo!.id}`, { enabled: true })).status).toBe(200);
  expect((await dev.call('GET', `/repos/${repo!.id}`)).body).toMatchObject({ enabled: true, indexStatus: 'queued' });
  expect((await dev.call('DELETE', '/orgs/acme/installation')).status).toBe(200);
  expect(await h.db.select().from(repositories)).toHaveLength(0);
  expect((await dev.call('POST', '/auth/logout')).status).toBe(200);
  expect((await dev.call('GET', '/me')).status).toBe(401);
});
