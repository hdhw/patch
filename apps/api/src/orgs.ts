import { NoModelError } from '@patch/ai';
import { PLANS, RemoveMember, roleAtLeast, UpdateMember, UpdateOrg } from '@patch/core';
import { aiCalls, and, auditLogs, count, desc, eq, findings, gte, inArray, isNotNull, lt, memberships, ne, organizations, pullRequests, repositories, reviews, sql, users } from '@patch/db';
import { monthStart, removeInstallation, reviewsThisMonth } from '@patch/engine';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiError, type Http, PAGE, Page, paged } from './http.ts';

export const Days = z.object({ days: z.coerce.number().pipe(z.union([z.literal(7), z.literal(30), z.literal(90)])).default(30) });
export const since = (days: number) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() - days + 1));
/** One entry per UTC day, with zeros where nothing happened. */
export function daily<T extends { day: string }, Z>(rows: T[], days: number, zero: Z) {
  const by = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(since(days).getTime() + i * 86_400_000).toISOString().slice(0, 10);
    return { ...zero, ...by.get(day), day };
  });
}
const n = sql<number>`count(*)::int`;
const seconds = sql<number | null>`percentile_cont(0.5) within group (order by extract(epoch from ${reviews.finishedAt} - ${reviews.startedAt}))`;
export const dayOf = (column: unknown) => sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD')`;

export function orgRoutes(app: FastifyInstance, h: Http) {
  const { s } = h;

  app.get('/api/orgs/:org', async (req) => {
    const { org, role } = await h.org(req);
    return {
      login: org.login, type: org.type, avatarUrl: org.avatarUrl, plan: org.plan, role, retentionDays: org.retentionDays, planRetentionDays: PLANS[org.plan].retentionDays,
      hasModel: await s.ai.route(org.id, 'standard').then(() => true, (e: unknown) => { if (e instanceof NoModelError) return false; throw e; }),
      connected: !!org.installationId && !org.githubSuspended, githubSuspended: org.githubSuspended, permissions: org.permissions,
      installationUrl: org.installationId ? `${s.env.GITHUB_WEB_URL}/${org.type === 'Organization' ? `organizations/${org.login}/` : ''}settings/installations/${org.installationId}` : null,
    };
  });
  app.patch('/api/orgs/:org', async (req) => {
    const { org, user } = await h.org(req, 'admin');
    const body = UpdateOrg.parse(req.body);
    if ((body.retentionDays ?? 0) > PLANS[org.plan].retentionDays) throw new ApiError(400, 'invalid', `The ${PLANS[org.plan].name} plan keeps data for up to ${PLANS[org.plan].retentionDays} days`);
    if (body.retentionDays) await s.db.update(organizations).set({ retentionDays: body.retentionDays }).where(eq(organizations.id, org.id));
    await h.audit(req, user, { orgId: org.id, action: 'org.updated', detail: body });
    return { ok: true };
  });
  app.delete('/api/orgs/:org/installation', async (req) => {
    const { org, user } = await h.org(req, 'owner');
    if (!org.installationId) throw new ApiError(409, 'not_connected', 'The app is not installed');
    await s.github.uninstall(org.installationId);
    // GitHub also sends an event, but the data should be gone when this request returns.
    await removeInstallation(s, org.installationId);
    await h.audit(req, user, { orgId: org.id, action: 'org.uninstalled' });
    return { ok: true };
  });

  app.get('/api/orgs/:org/members', async (req) => {
    const { org } = await h.org(req);
    return s.db.select({ userId: users.id, login: users.login, name: users.name, avatarUrl: users.avatarUrl, role: memberships.role, lastSeenAt: users.lastSeenAt })
      .from(memberships).innerJoin(users, eq(memberships.userId, users.id)).where(and(eq(memberships.orgId, org.id), eq(memberships.removed, false))).orderBy(users.login);
  });
  const changeMember = (orgId: string, userId: string, values: { role?: 'member' | 'admin' | 'owner'; removed?: boolean }) => s.db.transaction(async (tx) => {
    // Locking the organization keeps two owners from demoting each other at the same moment.
    await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, orgId)).for('update');
    const [m] = await tx.select().from(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId), eq(memberships.removed, false)));
    if (!m) throw new ApiError(404, 'not_found', 'This person is not a member');
    if (m.role === 'owner' && (values.removed || values.role !== 'owner')) {
      const [other] = await tx.select({ id: memberships.userId }).from(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.role, 'owner'), eq(memberships.removed, false), ne(memberships.userId, userId))).limit(1);
      if (!other) throw new ApiError(409, 'last_owner', 'An organization needs at least one owner. Make someone else an owner first.');
    }
    await tx.update(memberships).set(values).where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)));
    return m;
  });
  app.patch('/api/orgs/:org/members', async (req) => {
    const { org, user } = await h.org(req, 'owner');
    const { userId, role } = UpdateMember.parse(req.body);
    await changeMember(org.id, userId, { role });
    await h.audit(req, user, { orgId: org.id, action: 'member.role_changed', target: userId, detail: { role } });
    return { ok: true };
  });
  app.delete('/api/orgs/:org/members', async (req) => {
    const { org, user, role } = await h.org(req, 'admin');
    const { userId } = RemoveMember.parse(req.body);
    const [target] = await s.db.select({ role: memberships.role }).from(memberships).where(and(eq(memberships.orgId, org.id), eq(memberships.userId, userId)));
    if (target && !roleAtLeast(role, target.role)) throw new ApiError(403, 'forbidden', 'Only an owner can remove an owner');
    await changeMember(org.id, userId, { removed: true });
    await h.audit(req, user, { orgId: org.id, action: 'member.removed', target: userId });
    return { ok: true };
  });

  app.get('/api/orgs/:org/audit', async (req) => {
    const { org } = await h.org(req, 'admin');
    const { page } = Page.parse(req.query);
    return paged(await s.db.select({ id: auditLogs.id, actor: auditLogs.actor, action: auditLogs.action, target: auditLogs.target, detail: auditLogs.detail, createdAt: auditLogs.createdAt })
      .from(auditLogs).where(eq(auditLogs.orgId, org.id)).orderBy(desc(auditLogs.createdAt)).limit(PAGE + 1).offset((page - 1) * PAGE));
  });

  app.get('/api/orgs/:org/overview', async (req) => {
    const { org, user } = await h.org(req);
    const mine = and(eq(repositories.orgId, org.id), h.visible(user.id));
    const from = since(30), before = since(60);
    const [repos, days, prior, speed, severity, resolved, attention, recent, used] = await Promise.all([
      s.db.select({ total: n, enabled: sql<number>`count(*) filter (where ${repositories.enabled})::int`, indexed: sql<number>`count(*) filter (where ${repositories.indexStatus} = 'ready')::int` }).from(repositories).where(mine),
      s.db.select({ day: dayOf(reviews.createdAt), completed: sql<number>`count(*) filter (where ${reviews.status} = 'completed')::int`, failed: sql<number>`count(*) filter (where ${reviews.status} = 'failed')::int` })
        .from(reviews).innerJoin(repositories, eq(reviews.repoId, repositories.id)).where(and(mine, gte(reviews.createdAt, from))).groupBy(sql`1`),
      s.db.select({ n }).from(reviews).innerJoin(repositories, eq(reviews.repoId, repositories.id)).where(and(mine, gte(reviews.createdAt, before), lt(reviews.createdAt, from), eq(reviews.status, 'completed'))),
      s.db.select({ seconds }).from(reviews).innerJoin(repositories, eq(reviews.repoId, repositories.id)).where(and(mine, gte(reviews.createdAt, from), eq(reviews.status, 'completed'))),
      s.db.select({ severity: findings.severity, n }).from(findings).innerJoin(repositories, eq(findings.repoId, repositories.id)).where(and(mine, eq(findings.status, 'open'), eq(findings.repeated, false))).groupBy(findings.severity),
      s.db.select({ status: findings.status, n }).from(findings).innerJoin(repositories, eq(findings.repoId, repositories.id)).where(and(mine, gte(findings.createdAt, from), eq(findings.repeated, false))).groupBy(findings.status),
      s.db.select({ id: findings.id, reviewId: findings.reviewId, title: findings.title, severity: findings.severity, path: findings.path, startLine: findings.startLine, repo: repositories.fullName, number: pullRequests.number, createdAt: findings.createdAt })
        .from(findings).innerJoin(repositories, eq(findings.repoId, repositories.id)).innerJoin(reviews, eq(findings.reviewId, reviews.id)).innerJoin(pullRequests, eq(reviews.pullId, pullRequests.id))
        .where(and(mine, eq(findings.status, 'open'), eq(findings.repeated, false), inArray(findings.severity, ['critical', 'high']), eq(pullRequests.state, 'open')))
        .orderBy(sql`case ${findings.severity} when 'critical' then 0 else 1 end`, desc(findings.createdAt)).limit(6),
      reviewList(h, mine, 6, 0),
      reviewsThisMonth(s.db, org.id),
    ]);
    return {
      repositories: repos[0]!, days: daily(days, 30, { completed: 0, failed: 0 }), completed: days.reduce((a, d) => a + d.completed, 0), completedPrior: prior[0]!.n, medianSeconds: speed[0]!.seconds === null ? null : Number(speed[0]!.seconds),
      openBySeverity: Object.fromEntries(severity.map((r) => [r.severity, r.n])), outcomes: Object.fromEntries(resolved.map((r) => [r.status, r.n])), attention, recent,
      quota: { used, limit: PLANS[org.plan].reviewsPerMonth },
    };
  });

  app.get('/api/orgs/:org/usage', async (req) => {
    const { org } = await h.org(req);
    const { days } = Days.parse(req.query);
    const from = since(days), calls = and(eq(aiCalls.orgId, org.id), gte(aiCalls.createdAt, from));
    const input = sql<number>`coalesce(sum(${aiCalls.inputTokens}), 0)::float8`, output = sql<number>`coalesce(sum(${aiCalls.outputTokens}), 0)::float8`;
    const [perDay, byModel, byEffort, sources, used] = await Promise.all([
      s.db.select({ day: dayOf(aiCalls.createdAt), input, output }).from(aiCalls).where(calls).groupBy(sql`1`),
      s.db.select({
        provider: aiCalls.providerName, model: aiCalls.model, calls: n, failed: sql<number>`count(*) filter (where not ${aiCalls.ok})::int`, input, output, cached: sql<number>`coalesce(sum(${aiCalls.cachedTokens}), 0)::float8`,
        medianMs: sql<number>`percentile_cont(0.5) within group (order by ${aiCalls.durationMs})::float8`, cost: sql<number | null>`sum(${aiCalls.estimatedCost})`,
        /** Calls without a price or without reported tokens, so a cost total can say what it leaves out. */
        unpriced: sql<number>`count(*) filter (where ${aiCalls.ok} and ${aiCalls.estimatedCost} is null)::int`,
      }).from(aiCalls).where(calls).groupBy(aiCalls.providerName, aiCalls.model).orderBy(desc(n)),
      s.db.select({ effort: reviews.effort, reviews: n, seconds: sql<number | null>`(${seconds})::float8`, tokens: sql<number>`coalesce(sum((select sum(coalesce(c.input_tokens,0) + coalesce(c.output_tokens,0)) from ai_calls c where c.review_id = reviews.id)), 0)::float8` })
        .from(reviews).where(and(eq(reviews.orgId, org.id), gte(reviews.createdAt, from), eq(reviews.status, 'completed'))).groupBy(reviews.effort),
      s.db.select({ source: findings.source, status: findings.status, n }).from(findings).innerJoin(reviews, eq(findings.reviewId, reviews.id)).where(and(eq(reviews.orgId, org.id), gte(findings.createdAt, from), eq(findings.repeated, false))).groupBy(findings.source, findings.status),
      reviewsThisMonth(s.db, org.id),
    ]);
    return { days: daily(perDay, days, { input: 0, output: 0 }), byModel, byEffort, sources, quota: { used, limit: PLANS[org.plan].reviewsPerMonth, since: monthStart() } };
  });
}

/** Shared by the overview, the history page and the pull request page. */
export const reviewList = (h: Http, where: ReturnType<typeof and>, limit: number, offset: number) => h.s.db.select({
  id: reviews.id, status: reviews.status, stage: reviews.stage, effort: reviews.effort, trigger: reviews.trigger, error: reviews.error, createdAt: reviews.createdAt, startedAt: reviews.startedAt, finishedAt: reviews.finishedAt, headSha: reviews.headSha,
  repo: repositories.fullName, repoId: repositories.id, number: pullRequests.number, title: pullRequests.title, author: pullRequests.author,
  findings: sql<number>`(select count(*)::int from findings f where f.review_id = ${reviews.id})`,
  critical: sql<number>`(select count(*)::int from findings f where f.review_id = ${reviews.id} and f.severity in ('critical', 'high'))`,
}).from(reviews).innerJoin(repositories, eq(reviews.repoId, repositories.id)).innerJoin(pullRequests, eq(reviews.pullId, pullRequests.id)).where(where).orderBy(desc(reviews.createdAt)).limit(limit).offset(offset);
