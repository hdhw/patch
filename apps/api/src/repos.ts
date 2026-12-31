import { mergeSettings, UpdateRepo } from '@patch/core';
import { and, asc, conversations, count, desc, eq, fileEdges, findings, fixes, ilike, inArray, ne, or, pullRequests, repoFiles, repositories, reviews, sql, symbols } from '@patch/db';
import { pooled, searchCode, upsertPull } from '@patch/engine';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiError, type Http, idParam, like, notFound, PAGE, Page, paged } from './http.ts';

export function repoRoutes(app: FastifyInstance, h: Http) {
  const { s } = h;

  app.get('/api/orgs/:org/repos', async (req) => {
    const { org, user } = await h.org(req);
    const { q } = z.object({ q: z.string().max(100).default('') }).parse(req.query);
    // Columns inside these subqueries are written out: drizzle drops the table name when a select has one table.
    return s.db.select({
      id: repositories.id, fullName: repositories.fullName, private: repositories.private, enabled: repositories.enabled, settings: repositories.settings, indexStatus: repositories.indexStatus, indexedAt: repositories.indexedAt,
      language: sql<string | null>`${repositories.profile}->'languages'->0->>'name'`,
      openFindings: sql<number>`(select count(*)::int from findings f where f.repo_id = repositories.id and f.status = 'open' and not f.repeated)`,
      openPulls: sql<number>`(select count(*)::int from pull_requests p where p.repo_id = repositories.id and p.state = 'open')`,
      lastReviewAt: sql<string | null>`(select max(created_at) from reviews r where r.repo_id = repositories.id)`,
    }).from(repositories).where(and(eq(repositories.orgId, org.id), h.visible(user.id), q ? ilike(repositories.fullName, like(q)) : undefined)).orderBy(repositories.fullName);
  });

  app.get('/api/repos/:id', async (req) => {
    const { repo, org, role } = await h.repo(req, idParam(req));
    // What actually applies: `.patch.yml` on the default branch overrides the dashboard.
    const source = repo.enabled && org.installationId ? await s.repo(repo, org.installationId).file('.patch.yml', repo.defaultBranch).catch(() => null) : null;
    const { settings, error } = mergeSettings(repo.settings, source);
    return {
      id: repo.id, org: org.login, role, fullName: repo.fullName, url: `${s.env.GITHUB_WEB_URL}/${repo.fullName}`, private: repo.private, defaultBranch: repo.defaultBranch, enabled: repo.enabled, settings: repo.settings,
      config: { present: source !== null, error, effective: settings }, indexStatus: repo.indexStatus, indexedSha: repo.indexedSha, indexedAt: repo.indexedAt, indexError: repo.indexError, indexStats: repo.indexStats,
    };
  });

  app.patch('/api/repos/:id', async (req) => {
    const { repo, org, user } = await h.repo(req, idParam(req), 'admin');
    const { enabled, settings } = UpdateRepo.parse(req.body);
    if (enabled) h.installation(org);
    if (enabled === false) throw new ApiError(400, 'invalid', 'Use the disconnect action, which also deletes the stored data');
    await s.db.update(repositories).set({ ...(enabled ? { enabled } : {}), settings: { ...repo.settings, ...settings } }).where(eq(repositories.id, repo.id));
    if (enabled && !repo.enabled) await reindex(repo.id);
    await h.audit(req, user, { orgId: org.id, action: enabled && !repo.enabled ? 'repo.connected' : 'repo.updated', target: repo.fullName, detail: { ...settings, ...(settings?.instructions === undefined ? {} : { instructions: '(changed)' }) } });
    return { ok: true };
  });

  /** Stops reviews and deletes everything derived from the code. The row stays so it can be connected again. */
  app.delete('/api/repos/:id', async (req) => {
    const { repo, org, user } = await h.repo(req, idParam(req), 'admin');
    await s.db.transaction(async (tx) => {
      await tx.update(repositories).set({ enabled: false, indexStatus: 'none', indexedSha: null, indexedAt: null, indexError: null, indexStats: null, profile: null }).where(eq(repositories.id, repo.id));
      for (const t of [pullRequests, conversations, repoFiles, fixes]) await tx.delete(t).where(eq(t.repoId, repo.id));
    });
    await h.audit(req, user, { orgId: org.id, action: 'repo.disconnected', target: repo.fullName });
    return { ok: true };
  });

  const reindex = async (id: string) => {
    await s.db.update(repositories).set({ indexStatus: 'queued', indexError: null }).where(and(eq(repositories.id, id), ne(repositories.indexStatus, 'running')));
    await s.enqueueIndex(id);
  };
  app.post('/api/repos/:id/index', async (req) => {
    const { repo, org } = await h.repo(req, idParam(req), 'admin');
    h.installation(org);
    if (!repo.enabled) throw new ApiError(409, 'not_connected', 'This repository is disconnected');
    await h.limit(`index:${repo.id}`, 4, 600);
    await reindex(repo.id);
    return { ok: true };
  });

  app.get('/api/repos/:id/intelligence', async (req) => {
    const { repo } = await h.repo(req, idParam(req));
    const keyPaths = (repo.profile?.keyFiles ?? []).slice(0, 14).map((f) => f.path);
    const [edges, keySymbols, history] = await Promise.all([
      keyPaths.length ? s.db.select({ from: repoFiles.path, to: sql<string>`${fileEdges.toPath}` }).from(fileEdges).innerJoin(repoFiles, eq(fileEdges.fileId, repoFiles.id)).where(and(eq(fileEdges.repoId, repo.id), inArray(fileEdges.toPath, keyPaths))).limit(400) : [],
      keyPaths.length ? s.db.select({ path: repoFiles.path, name: symbols.name, kind: symbols.kind, parent: symbols.parent, signature: symbols.signature, startLine: symbols.startLine }).from(symbols).innerJoin(repoFiles, eq(symbols.fileId, repoFiles.id)).where(and(eq(symbols.repoId, repo.id), inArray(repoFiles.path, keyPaths), inArray(symbols.kind, ['function', 'class', 'interface', 'type']))).orderBy(repoFiles.path, symbols.startLine).limit(200) : [],
      s.db.select({ path: findings.path, total: count(), open: sql<number>`count(*) filter (where ${findings.status} = 'open')::int` }).from(findings).where(and(eq(findings.repoId, repo.id), eq(findings.repeated, false))).groupBy(findings.path).orderBy(desc(count())).limit(10),
    ]);
    return { fullName: repo.fullName, indexStatus: repo.indexStatus, indexedSha: repo.indexedSha, indexedAt: repo.indexedAt, indexError: repo.indexError, stats: repo.indexStats, profile: repo.profile, edges, symbols: keySymbols, history };
  });
  app.get('/api/repos/:id/search', async (req) => {
    const { repo, org } = await h.repo(req, idParam(req));
    const { q } = z.object({ q: z.string().trim().min(2).max(300) }).parse(req.query);
    await h.limit(`search:${repo.id}`, 60, 60);
    return searchCode(s, { orgId: org.id, repoId: repo.id }, q, 12);
  });
  app.get('/api/repos/:id/file', async (req) => {
    const { repo } = await h.repo(req, idParam(req));
    const { path } = z.object({ path: z.string().min(1).max(500) }).parse(req.query);
    const [file] = await s.db.select().from(repoFiles).where(and(eq(repoFiles.repoId, repo.id), eq(repoFiles.path, path)));
    if (!file) throw notFound();
    const [list, imports, importedBy] = await Promise.all([
      s.db.select({ name: symbols.name, kind: symbols.kind, parent: symbols.parent, signature: symbols.signature, startLine: symbols.startLine, endLine: symbols.endLine }).from(symbols).where(eq(symbols.fileId, file.id)).orderBy(asc(symbols.startLine)),
      s.db.select({ specifier: fileEdges.specifier, path: fileEdges.toPath }).from(fileEdges).where(eq(fileEdges.fileId, file.id)),
      s.db.select({ path: repoFiles.path }).from(fileEdges).innerJoin(repoFiles, eq(fileEdges.fileId, repoFiles.id)).where(and(eq(fileEdges.repoId, repo.id), eq(fileEdges.toPath, path))),
    ]);
    return { path, language: file.language, lines: file.lines, bytes: file.bytes, url: `${s.env.GITHUB_WEB_URL}/${repo.fullName}/blob/${repo.indexedSha ?? repo.defaultBranch}/${path}`, symbols: list, imports, importedBy: importedBy.map((r) => r.path) };
  });

  app.get('/api/orgs/:org/pulls', async (req) => {
    const { org, user } = await h.org(req);
    const { page, q, state, repo } = Page.extend({ q: z.string().max(100).default(''), state: z.enum(['open', 'closed', 'all']).default('open'), repo: z.uuid().optional() }).parse(req.query);
    const last = sql`(select r2.id from reviews r2 where r2.pull_id = ${pullRequests.id} order by r2.created_at desc limit 1)`;
    return paged(await s.db.select({
      id: pullRequests.id, repo: repositories.fullName, repoId: repositories.id, number: pullRequests.number, title: pullRequests.title, author: pullRequests.author, state: pullRequests.state, draft: pullRequests.draft, headRef: pullRequests.headRef, baseRef: pullRequests.baseRef,
      additions: pullRequests.additions, deletions: pullRequests.deletions, changedFiles: pullRequests.changedFiles, updatedAt: pullRequests.updatedAt, url: sql<string>`${`${s.env.GITHUB_WEB_URL}/`} || ${repositories.fullName} || '/pull/' || ${pullRequests.number}`,
      reviewId: reviews.id, reviewStatus: reviews.status, reviewStage: reviews.stage, reviewError: reviews.error, reviewEffort: reviews.effort, reviewCurrent: sql<boolean | null>`${reviews.headSha} = ${pullRequests.headSha}`,
      findings: sql<number>`(select count(*)::int from findings f where f.review_id = ${reviews.id} and f.status = 'open')`,
    }).from(pullRequests).innerJoin(repositories, eq(pullRequests.repoId, repositories.id)).leftJoin(reviews, sql`${reviews.id} = ${last}`)
      .where(and(eq(repositories.orgId, org.id), h.visible(user.id), state === 'all' ? undefined : state === 'open' ? eq(pullRequests.state, 'open') : ne(pullRequests.state, 'open'), repo ? eq(repositories.id, repo) : undefined,
        q ? or(ilike(pullRequests.title, like(q)), ilike(pullRequests.author, like(q)), /^#?\d{1,9}$/.test(q) ? eq(pullRequests.number, Number(q.replace('#', ''))) : undefined) : undefined))
      .orderBy(desc(pullRequests.updatedAt)).limit(PAGE + 1).offset((page - 1) * PAGE));
  });
  /** Loads the 200 most recently updated pull requests, open and closed. */
  app.post('/api/repos/:id/pulls/sync', async (req) => {
    const { repo, org } = await h.repo(req, idParam(req));
    const installation = h.installation(org);
    if (!repo.enabled) throw new ApiError(409, 'not_connected', 'This repository is disconnected');
    await h.limit(`pulls:${repo.id}`, 6, 60);
    const pulls = await s.repo(repo, installation).pulls('all', 200);
    await pooled(pulls, 8, (p) => upsertPull(s, repo.id, p));
    return { count: pulls.length };
  });
}
