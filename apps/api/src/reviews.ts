import { ApplyFix, CATEGORIES, CreateReview, EFFORTS, FINDING_STATUSES, REVIEW_STATUSES, SEVERITIES, UpdateFinding, UpdateFix } from '@patch/core';
import { aiCalls, and, asc, conversations, desc, eq, findings, fixes, ilike, inArray, or, pullRequests, repositories, reviews, sql, users } from '@patch/db';
import { applyFix, createReview, fixForFinding, upsertPull, userToken } from '@patch/engine';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError, type Http, idParam, like, notFound, PAGE, Page, paged } from './http.ts';
import { reviewList } from './orgs.ts';

const severityOrder = sql`array_position(array['critical','high','medium','low','info'], ${findings.severity})`;

export function reviewRoutes(app: FastifyInstance, h: Http) {
  const { s } = h;
  const flag = async (name: 'reviews' | 'fixes', message: string) => {
    if (!(await s.settings()).flags[name]) throw new ApiError(503, 'paused', message);
  };
  const reviewOf = async (req: FastifyRequest) => {
    const [review] = await s.db.select().from(reviews).where(eq(reviews.id, idParam(req)));
    if (!review) throw notFound();
    return { review, ...(await h.repo(req, review.repoId)) };
  };

  app.post('/api/pulls/:id/reviews', async (req) => {
    const [pull] = await s.db.select().from(pullRequests).where(eq(pullRequests.id, idParam(req)));
    if (!pull) throw notFound();
    const { repo, org, user } = await h.repo(req, pull.repoId);
    const { effort } = CreateReview.parse(req.body ?? {});
    await flag('reviews', 'Reviews are paused by an administrator');
    await h.limit(`review:${user.id}`, (await s.settings()).rateLimits.manualReviewsPerHour, 3600);
    // The stored commit may be behind if an event is still on its way.
    await upsertPull(s, repo.id, await s.repo(repo, h.installation(org)).pull(pull.number));
    const review = await createReview(s, { pullId: pull.id, trigger: 'manual', userId: user.id, ...(effort ? { effort } : {}) });
    await h.audit(req, user, { orgId: org.id, action: 'review.requested', target: `${repo.fullName}#${pull.number}`, detail: { effort: review!.effort } });
    return { id: review!.id, effort: review!.effort };
  });

  app.get('/api/orgs/:org/reviews', async (req) => {
    const { org, user } = await h.org(req);
    const { page, status, effort, repo, pull } = Page.extend({ status: z.enum(REVIEW_STATUSES).optional(), effort: z.enum(EFFORTS).optional(), repo: z.uuid().optional(), pull: z.uuid().optional() }).parse(req.query);
    return paged(await reviewList(h, and(
      eq(reviews.orgId, org.id), h.visible(user.id), status && eq(reviews.status, status), effort && eq(reviews.effort, effort), repo ? eq(reviews.repoId, repo) : undefined, pull ? eq(reviews.pullId, pull) : undefined,
    ), PAGE + 1, (page - 1) * PAGE));
  });

  app.get('/api/reviews/:id', async (req) => {
    const { review, repo, org, role } = await reviewOf(req);
    const [[pull], list, calls, requested, history] = await Promise.all([
      s.db.select().from(pullRequests).where(eq(pullRequests.id, review.pullId)),
      s.db.select({ finding: findings, fix: fixes }).from(findings).leftJoin(fixes, eq(fixes.findingId, findings.id)).where(eq(findings.reviewId, review.id)).orderBy(severityOrder, desc(findings.confidence), asc(findings.path)),
      s.db.select({ purpose: aiCalls.purpose, provider: aiCalls.providerName, model: aiCalls.model, inputTokens: aiCalls.inputTokens, cachedTokens: aiCalls.cachedTokens, outputTokens: aiCalls.outputTokens, durationMs: aiCalls.durationMs, estimatedCost: aiCalls.estimatedCost, ok: aiCalls.ok, error: aiCalls.error })
        .from(aiCalls).where(eq(aiCalls.reviewId, review.id)).orderBy(aiCalls.createdAt),
      review.requestedBy ? s.db.select({ login: users.login }).from(users).where(eq(users.id, review.requestedBy)) : [],
      s.db.select({ id: reviews.id, status: reviews.status, effort: reviews.effort, headSha: reviews.headSha, createdAt: reviews.createdAt }).from(reviews).where(eq(reviews.pullId, review.pullId)).orderBy(desc(reviews.createdAt)).limit(10),
    ]);
    return {
      ...review, requestedBy: requested[0]?.login ?? null, role, org: org.login, repo: { id: repo.id, fullName: repo.fullName },
      pull: { ...pull!, url: `${s.env.GITHUB_WEB_URL}/${repo.fullName}/pull/${pull!.number}` }, findings: list.map((r) => ({ ...r.finding, fix: r.fix })), calls, history,
    };
  });
  /** The reviewed diff, read from GitHub on demand. Patch does not keep a copy. */
  app.get('/api/reviews/:id/files', async (req) => {
    const { review, repo, org } = await reviewOf(req);
    if (!review.baseSha) return { files: [], unavailable: 'The diff appears once the review has started.' };
    const files = await s.repo(repo, h.installation(org)).compare(review.baseSha, review.headSha).catch(() => null);
    if (!files) return { files: [], unavailable: 'GitHub no longer has these commits.' };
    return { files: files.map((f) => ({ path: f.filename, previousPath: f.previous_filename ?? null, status: f.status, additions: f.additions, deletions: f.deletions, patch: f.patch ?? null })), unavailable: null };
  });
  app.post('/api/reviews/:id/cancel', async (req) => {
    const { review, org, repo, user } = await reviewOf(req);
    const [done] = await s.db.update(reviews).set({ status: 'cancelled', stage: null, finishedAt: new Date(), error: `Cancelled by ${user.login}` }).where(and(eq(reviews.id, review.id), inArray(reviews.status, ['queued', 'running']))).returning({ id: reviews.id });
    if (!done) throw new ApiError(409, 'finished', 'This review has already finished');
    await h.audit(req, user, { orgId: org.id, action: 'review.cancelled', target: `${repo.fullName} ${review.id}` });
    return { ok: true };
  });

  app.get('/api/orgs/:org/findings', async (req) => {
    const { org, user } = await h.org(req);
    const { page, status, severity, category, repo, q } = Page.extend({
      status: z.enum([...FINDING_STATUSES, 'all']).default('open'), severity: z.enum(SEVERITIES).optional(), category: z.enum(CATEGORIES).optional(), repo: z.uuid().optional(), q: z.string().max(100).default(''),
    }).parse(req.query);
    const where = and(eq(repositories.orgId, org.id), h.visible(user.id), eq(findings.repeated, false), category && eq(findings.category, category), repo ? eq(findings.repoId, repo) : undefined, q ? or(ilike(findings.title, like(q)), ilike(findings.path, like(q))) : undefined);
    const [rows, totals] = await Promise.all([
      s.db.select({
        id: findings.id, reviewId: findings.reviewId, title: findings.title, description: findings.description, severity: findings.severity, category: findings.category, source: findings.source, confidence: findings.confidence, status: findings.status, path: findings.path, startLine: findings.startLine,
        createdAt: findings.createdAt, repo: repositories.fullName, number: pullRequests.number,
      }).from(findings).innerJoin(repositories, eq(findings.repoId, repositories.id)).innerJoin(reviews, eq(findings.reviewId, reviews.id)).innerJoin(pullRequests, eq(reviews.pullId, pullRequests.id))
        .where(and(where, status === 'all' ? undefined : eq(findings.status, status), severity && eq(findings.severity, severity))).orderBy(severityOrder, desc(findings.createdAt)).limit(PAGE + 1).offset((page - 1) * PAGE),
      s.db.select({ severity: findings.severity, n: sql<number>`count(*)::int` }).from(findings).innerJoin(repositories, eq(findings.repoId, repositories.id)).where(and(where, eq(findings.status, 'open'))).groupBy(findings.severity),
    ]);
    return { ...paged(rows), open: Object.fromEntries(totals.map((t) => [t.severity, t.n])) };
  });

  const findingOf = async (req: FastifyRequest) => {
    const [row] = await s.db.select({ finding: findings, pullId: reviews.pullId }).from(findings).innerJoin(reviews, eq(findings.reviewId, reviews.id)).where(eq(findings.id, idParam(req)));
    if (!row) throw notFound();
    return { ...row, ...(await h.repo(req, row.finding.repoId)) };
  };
  app.patch('/api/findings/:id', async (req) => {
    const { finding, pullId, org, user } = await findingOf(req);
    const { status, note } = UpdateFinding.parse(req.body);
    // The same problem may have a row in several reviews of this pull request.
    await s.db.update(findings).set({ status, statusNote: note ?? null, statusBy: user.id }).where(and(eq(findings.repoId, finding.repoId), eq(findings.fingerprint, finding.fingerprint), sql`${findings.reviewId} in (select id from reviews where pull_id = ${pullId})`));
    await h.audit(req, user, { orgId: org.id, action: `finding.${status}`, target: finding.title, ...(note ? { detail: { note } } : {}) });
    return { ok: true };
  });

  app.post('/api/findings/:id/fix', async (req) => {
    const { finding, user } = await findingOf(req);
    await flag('fixes', 'Fixes are turned off by an administrator');
    await h.limit(`chat:${user.id}`, (await s.settings()).rateLimits.chatPerHour, 3600);
    return fixForFinding(s, finding.id);
  });
  const fixOf = async (req: FastifyRequest) => {
    const [fix] = await s.db.select().from(fixes).where(eq(fixes.id, idParam(req)));
    if (!fix) throw notFound();
    const access = await h.repo(req, fix.repoId);
    // A fix from a chat is as private as the conversation it came from.
    if (fix.conversationId && !(await s.db.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.id, fix.conversationId), eq(conversations.userId, access.user.id)))).length) throw notFound();
    return { fix, ...access };
  };
  app.get('/api/fixes/:id', async (req) => (await fixOf(req)).fix);
  app.patch('/api/fixes/:id', async (req) => {
    const { fix } = await fixOf(req);
    const { replacement, version } = UpdateFix.parse(req.body);
    const [saved] = await s.db.update(fixes).set({ replacement: replacement.replaceAll('\r\n', '\n'), version: sql`${fixes.version} + 1`, status: 'proposed', error: null, updatedAt: new Date() })
      .where(and(eq(fixes.id, fix.id), eq(fixes.version, version), inArray(fixes.status, ['proposed', 'failed']))).returning();
    if (!saved) throw new ApiError(409, 'conflict', 'This fix changed since you opened it. Reload to see the current version.');
    return saved;
  });
  app.post('/api/fixes/:id/apply', async (req) => {
    const { fix, repo, org, user } = await fixOf(req);
    const { mode, version } = ApplyFix.parse(req.body);
    await flag('fixes', 'Fixes are turned off by an administrator');
    h.installation(org);
    if (mode === 'branch') {
      const token = await userToken(s, user);
      if (!token || !(await s.github.canPush(token, repo.fullName))) throw new ApiError(403, 'forbidden', 'Opening a fix pull request needs write access to this repository on GitHub');
    }
    const done = await applyFix(s, { fixId: fix.id, userId: user.id, userLogin: user.login, mode, version });
    await h.audit(req, user, { orgId: org.id, action: 'fix.applied', target: `${repo.fullName} ${fix.path}`, detail: { mode, url: done.resultUrl } });
    return done;
  });
  app.post('/api/fixes/:id/reject', async (req) => {
    const { fix } = await fixOf(req);
    const [done] = await s.db.update(fixes).set({ status: 'rejected', updatedAt: new Date() }).where(and(eq(fixes.id, fix.id), inArray(fixes.status, ['proposed', 'failed']))).returning();
    if (!done) throw new ApiError(409, 'conflict', 'This fix was already handled');
    return done;
  });
}
