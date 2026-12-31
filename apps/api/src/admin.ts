import { AdminUpdateOrg, AdminUpdateUser, PlatformSettings } from '@patch/core';
import { aiCalls, and, auditLogs, count, desc, eq, gte, ilike, isNotNull, or, organizations, repositories, reviews, sessions, settings, sql, users, webhookDeliveries } from '@patch/db';
import { checkHealth, QUEUES, type QueueName, workers } from '@patch/engine';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { aiRoutes } from './ai.ts';
import { ApiError, type Http, idParam, like, notFound, PAGE, Page, paged, param } from './http.ts';
import { daily, dayOf, Days, since } from './orgs.ts';

const Search = Page.extend({ q: z.string().max(100).default('') });

export function adminRoutes(app: FastifyInstance, h: Http) {
  const { s } = h;
  aiRoutes(app, h, '/api/admin', async (req) => ({ orgId: null, user: await h.admin(req) }));

  app.get('/api/admin/overview', async (req) => {
    await h.admin(req);
    const day = new Date(Date.now() - 86_400_000), week = new Date(Date.now() - 7 * 86_400_000);
    const [[u], [o], [r], statuses, queues, live, [hooks]] = await Promise.all([
      s.db.select({ total: count(), active: sql<number>`count(*) filter (where ${gte(users.lastSeenAt, week)})::int` }).from(users),
      s.db.select({ total: count(), connected: sql<number>`count(*) filter (where ${isNotNull(organizations.installationId)})::int` }).from(organizations),
      s.db.select({ total: count(), indexed: sql<number>`count(*) filter (where ${repositories.indexStatus} = 'ready')::int` }).from(repositories),
      s.db.select({ status: reviews.status, n: sql<number>`count(*)::int` }).from(reviews).where(gte(reviews.createdAt, day)).groupBy(reviews.status),
      queueCounts(), workers(s),
      s.db.select({ failed: sql<number>`count(*) filter (where ${webhookDeliveries.status} = 'failed')::int`, waiting: sql<number>`count(*) filter (where ${webhookDeliveries.status} = 'received')::int` }).from(webhookDeliveries).where(gte(webhookDeliveries.receivedAt, week)),
    ]);
    return { users: u!, orgs: o!, repositories: r!, reviews24h: Object.fromEntries(statuses.map((x) => [x.status, x.n])), queues, workers: live, webhooks: hooks! };
  });

  app.get('/api/admin/users', async (req) => {
    await h.admin(req);
    const { page, q } = Search.parse(req.query);
    return paged(await s.db.select({ id: users.id, login: users.login, name: users.name, avatarUrl: users.avatarUrl, isAdmin: users.isAdmin, suspended: users.suspended, createdAt: users.createdAt, lastSeenAt: users.lastSeenAt, orgs: sql<number>`(select count(*)::int from memberships m where m.user_id = users.id and not m.removed)` })
      .from(users).where(q ? or(ilike(users.login, like(q)), ilike(users.name, like(q))) : undefined).orderBy(desc(users.lastSeenAt)).limit(PAGE + 1).offset((page - 1) * PAGE));
  });
  app.patch('/api/admin/users/:id', async (req) => {
    const admin = await h.admin(req), id = idParam(req), b = AdminUpdateUser.parse(req.body);
    if (id === admin.id) throw new ApiError(409, 'self', 'You cannot change your own administrator account');
    if (!Object.keys(b).length) throw new ApiError(400, 'invalid', 'Nothing to change');
    const [u] = await s.db.update(users).set(b).where(eq(users.id, id)).returning();
    if (!u) throw notFound();
    if (b.suspended) await s.db.delete(sessions).where(eq(sessions.userId, id));
    await h.audit(req, admin, { action: 'admin.user_updated', target: u.login, detail: b });
    return { ok: true };
  });

  app.get('/api/admin/orgs', async (req) => {
    await h.admin(req);
    const { page, q } = Search.parse(req.query);
    return paged(await s.db.select({
      id: organizations.id, login: organizations.login, type: organizations.type, avatarUrl: organizations.avatarUrl, plan: organizations.plan, suspended: organizations.suspended, connected: sql<boolean>`${organizations.installationId} is not null`, createdAt: organizations.createdAt, hasSubscription: sql<boolean>`${organizations.stripeSubscriptionId} is not null`,
      members: sql<number>`(select count(*)::int from memberships m where m.org_id = organizations.id and not m.removed)`, repositories: sql<number>`(select count(*)::int from repositories r where r.org_id = organizations.id)`,
      reviews30d: sql<number>`(select count(*)::int from review_ledger l where l.org_id = organizations.id and l.created_at > now() - interval '30 days')`,
    }).from(organizations).where(q ? ilike(organizations.login, like(q)) : undefined).orderBy(desc(organizations.createdAt)).limit(PAGE + 1).offset((page - 1) * PAGE));
  });
  app.patch('/api/admin/orgs/:id', async (req) => {
    const admin = await h.admin(req), b = AdminUpdateOrg.parse(req.body);
    if (!Object.keys(b).length) throw new ApiError(400, 'invalid', 'Nothing to change');
    const [current] = await s.db.select().from(organizations).where(eq(organizations.id, idParam(req)));
    if (!current) throw notFound();
    if (b.plan && current.stripeSubscriptionId) throw new ApiError(409, 'subscribed', 'This organization pays through Stripe. Change the plan there.');
    await s.db.update(organizations).set(b).where(eq(organizations.id, current.id));
    await h.audit(req, admin, { orgId: current.id, action: 'admin.org_updated', target: current.login, detail: b });
    return { ok: true };
  });

  const queueCounts = () => Promise.all(QUEUES.map(async (name) => ({ name, ...(await s.queues[name].getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed')) }) as { name: QueueName; waiting: number; active: number; delayed: number; completed: number; failed: number }));
  const queueOf = (req: FastifyRequest) => {
    const name = QUEUES.find((q) => q === param(req, 'queue'));
    if (!name) throw notFound();
    return { name, queue: s.queues[name] };
  };
  app.get('/api/admin/queues', async (req) => {
    await h.admin(req);
    return { queues: await queueCounts(), workers: await workers(s) };
  });
  app.get('/api/admin/queues/:queue/jobs', async (req) => {
    await h.admin(req);
    const { queue } = queueOf(req);
    const { page, state } = Page.extend({ state: z.enum(['failed', 'waiting', 'active', 'delayed', 'completed']).default('failed') }).parse(req.query);
    const jobs = await queue.getJobs([state], (page - 1) * PAGE, page * PAGE, false);
    return paged(jobs.filter(Boolean).map((j) => ({ id: j.id!, name: j.name, data: j.data as Record<string, string>, attempts: j.attemptsMade, error: j.failedReason ?? null, stack: j.stacktrace?.at(-1)?.slice(0, 4000) ?? null, queuedAt: new Date(j.timestamp), startedAt: j.processedOn ? new Date(j.processedOn) : null, finishedAt: j.finishedOn ? new Date(j.finishedOn) : null })));
  });
  app.post('/api/admin/queues/:queue/jobs/:id/retry', async (req) => {
    const admin = await h.admin(req), { name, queue } = queueOf(req);
    const job = await queue.getJob(param(req, 'id'));
    if (!job || !(await job.isFailed())) throw new ApiError(409, 'not_failed', 'Only a failed job can be retried');
    const { id } = job.data as { id?: string };
    // A finished row makes the worker skip the job, so it goes back to the state it had before.
    if (name === 'reviews') await s.db.update(reviews).set({ status: 'queued', error: null, finishedAt: null }).where(and(eq(reviews.id, id!), eq(reviews.status, 'failed')));
    if (name === 'webhooks') await s.db.update(webhookDeliveries).set({ status: 'received', error: null, processedAt: null }).where(and(eq(webhookDeliveries.id, id!), eq(webhookDeliveries.status, 'failed')));
    await job.retry('failed', { resetAttemptsMade: true });
    await h.audit(req, admin, { action: 'admin.job_retried', target: `${name} ${job.id}` });
    return { ok: true };
  });

  app.get('/api/admin/usage', async (req) => {
    await h.admin(req);
    const { days } = Days.parse(req.query);
    const where = gte(aiCalls.createdAt, since(days));
    const input = sql<number>`coalesce(sum(${aiCalls.inputTokens}), 0)::float8`, output = sql<number>`coalesce(sum(${aiCalls.outputTokens}), 0)::float8`, cost = sql<number | null>`sum(${aiCalls.estimatedCost})`;
    const n = sql<number>`count(*)::int`, failed = sql<number>`count(*) filter (where not ${aiCalls.ok})::int`, unpriced = sql<number>`count(*) filter (where ${aiCalls.ok} and ${aiCalls.estimatedCost} is null)::int`;
    const [perDay, byModel, byOrg, errors] = await Promise.all([
      s.db.select({ day: dayOf(aiCalls.createdAt), input, output, cost }).from(aiCalls).where(where).groupBy(sql`1`),
      s.db.select({ provider: aiCalls.providerName, model: aiCalls.model, calls: n, failed, input, output, cost, unpriced, medianMs: sql<number>`percentile_cont(0.5) within group (order by ${aiCalls.durationMs})::float8` }).from(aiCalls).where(where).groupBy(aiCalls.providerName, aiCalls.model).orderBy(desc(n)),
      s.db.select({ org: organizations.login, calls: n, input, output, cost, unpriced }).from(aiCalls).leftJoin(organizations, eq(aiCalls.orgId, organizations.id)).where(where).groupBy(organizations.login).orderBy(desc(n)).limit(25),
      s.db.select({ provider: aiCalls.providerName, model: aiCalls.model, purpose: aiCalls.purpose, error: aiCalls.error, createdAt: aiCalls.createdAt }).from(aiCalls).where(and(where, eq(aiCalls.ok, false))).orderBy(desc(aiCalls.createdAt)).limit(20),
    ]);
    return { days: daily(perDay, days, { input: 0, output: 0, cost: null as number | null }), byModel, byOrg, errors };
  });

  app.get('/api/admin/settings', async (req) => {
    await h.admin(req);
    s.forgetSettings();
    return s.settings();
  });
  app.put('/api/admin/settings', async (req) => {
    const admin = await h.admin(req), value = PlatformSettings.parse(req.body);
    await s.db.insert(settings).values({ key: 'platform', value }).onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
    s.forgetSettings();
    await h.audit(req, admin, { action: 'admin.settings_updated', detail: value });
    return value;
  });

  app.get('/api/admin/audit', async (req) => {
    await h.admin(req);
    const { page, q } = Search.parse(req.query);
    return paged(await s.db.select({ id: auditLogs.id, org: organizations.login, actor: auditLogs.actor, action: auditLogs.action, target: auditLogs.target, detail: auditLogs.detail, ip: auditLogs.ip, createdAt: auditLogs.createdAt }).from(auditLogs).leftJoin(organizations, eq(auditLogs.orgId, organizations.id))
      .where(q ? or(ilike(auditLogs.actor, like(q)), ilike(auditLogs.action, like(q)), ilike(auditLogs.target, like(q))) : undefined).orderBy(desc(auditLogs.createdAt)).limit(PAGE + 1).offset((page - 1) * PAGE));
  });

  app.get('/api/admin/health', async (req) => {
    await h.admin(req);
    const [now, live, failedHooks] = await Promise.all([
      checkHealth(s), workers(s),
      s.db.select({ id: webhookDeliveries.id, source: webhookDeliveries.source, event: webhookDeliveries.event, error: webhookDeliveries.error, receivedAt: webhookDeliveries.receivedAt }).from(webhookDeliveries).where(eq(webhookDeliveries.status, 'failed')).orderBy(desc(webhookDeliveries.receivedAt)).limit(20),
    ]);
    return { checkedAt: new Date(), components: now, workers: live, failedWebhooks: failedHooks, analyzerConfigured: !!s.env.ANALYZER_URL };
  });
}
