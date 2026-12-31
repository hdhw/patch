import type { CallScope } from '@patch/ai';
import { EFFORT, type EffortConfig, type Effort, EFFORTS, mergeSettings, pathFilter, PLANS, redact, type Reviewer } from '@patch/core';
import { aiCalls, and, desc, eq, findings as findingsTable, inArray, ne, organizations, pullRequests, repositories, reviews, type ReviewStats, sql } from '@patch/db';
import type { GhPullFile } from '@patch/github';
import { parsePatch, redactHunks, renderFile, reversePatch } from './diff.ts';
import { pooled } from './indexer.ts';
import * as prompts from './prompts.ts';
import { inlineComment, publish, summaryBody } from './publish.ts';
import { approxTokens, excerpt, identifiers, relatedFiles } from './retrieve.ts';
import type { Services } from './services.ts';
import { dependencyFindings, secretFindings, semgrepDrafts, semgrepFindings, syntaxFindings } from './static.ts';
import { applyThresholds, type ChangedFile, changedFile, dedupe, type Draft, type Dropped, type Finding, locate, merge, sameIssue, validate } from './validate.ts';

const MAX_BATCHES = 6, MAX_CHANGED_FILES = 300, TIME_LIMIT_MS = 45 * 60_000;

/** The review was cancelled or replaced by a newer one. Not a failure. */
export class ReviewStopped extends Error {}

type Batch = { files: ChangedFile[]; context: string; wrap: ReturnType<typeof prompts.untrusted>['wrap'] };

export async function runReview(s: Services, reviewId: string) {
  const [row] = await s.db.select({ review: reviews, repo: repositories, org: organizations, pull: pullRequests }).from(reviews)
    .innerJoin(repositories, eq(reviews.repoId, repositories.id)).innerJoin(organizations, eq(reviews.orgId, organizations.id)).innerJoin(pullRequests, eq(reviews.pullId, pullRequests.id))
    .where(eq(reviews.id, reviewId));
  if (!row || (row.review.status !== 'queued' && row.review.status !== 'running')) return;
  const { review, repo, org, pull } = row;
  const finish = (status: 'skipped' | 'completed', values: Partial<typeof reviews.$inferInsert>) =>
    s.db.update(reviews).set({ ...values, status, stage: null, finishedAt: new Date() }).where(and(eq(reviews.id, reviewId), eq(reviews.status, 'running')));
  await s.db.update(reviews).set({ status: 'running', startedAt: sql`coalesce(${reviews.startedAt}, now())`, error: null }).where(and(eq(reviews.id, reviewId), inArray(reviews.status, ['queued', 'running'])));
  if (!repo.enabled || !org.installationId || org.suspended || org.githubSuspended) return finish('skipped', { error: 'The repository is no longer connected' });
  if (!(await s.settings()).flags.reviews) return finish('skipped', { error: 'Reviews are paused by an administrator' });

  const signal = AbortSignal.timeout(TIME_LIMIT_MS);
  const stage = async (name: string) => {
    const [r] = await s.db.update(reviews).set({ stage: name }).where(and(eq(reviews.id, reviewId), eq(reviews.status, 'running'))).returning({ id: reviews.id });
    if (!r) throw new ReviewStopped();
    if (signal.aborted) throw new Error('The review exceeded its time limit');
  };
  const api = s.repo(repo, org.installationId);
  const notes: string[] = [];

  await stage('fetch');
  const [gh, listed] = await Promise.all([api.pull(pull.number), api.pullFiles(pull.number)]);
  if (gh.head.sha !== review.headSha) return finish('skipped', { error: 'The pull request has newer commits' });
  await s.db.update(reviews).set({ baseSha: gh.base.sha }).where(eq(reviews.id, reviewId));
  const { settings, error: configError } = mergeSettings(repo.settings, await api.file('.patch.yml', gh.base.sha));
  if (configError) notes.push(`${configError}. The dashboard settings were used instead.`);
  const effort = allowedEffort(review.effort, org.plan);
  if (effort !== review.effort) notes.push(`The ${PLANS[org.plan].name} plan does not include ${EFFORT[review.effort].label} reviews, so this one ran at ${EFFORT[effort].label}.`);
  const cfg = EFFORT[effort];

  const skipped: string[] = [];
  const allowed = pathFilter(settings.excludedPaths);
  const wanted = listed.filter((f) => f.status !== 'removed' && (allowed(f.filename) || (skipped.push(f.filename), false)));
  if (wanted.length > MAX_CHANGED_FILES) notes.push(`This pull request changes ${wanted.length} files. The first ${MAX_CHANGED_FILES} were reviewed.`);
  const files = new Map((await pooled(wanted.slice(0, MAX_CHANGED_FILES), 8, (f) => load(f))).flatMap((f) => (f ? [[f.path, f] as const] : [])));

  async function load(f: GhPullFile) {
    if (f.patch === undefined) {
      // A pure rename has no diff and needs no review.
      if (f.status !== 'renamed') skipped.push(f.filename);
      return null;
    }
    const raw = await api.file(f.filename, review.headSha);
    if (raw === null) return void skipped.push(f.filename);
    const text = raw.replaceAll('\r\n', '\n');
    const hunks = parsePatch(f.patch.replaceAll('\r\n', '\n').replace(/\r$/gm, ''));
    const content = redact(text), base = f.status === 'added' ? null : redact(reversePatch(text, hunks));
    return changedFile({ path: f.filename, status: f.status, raw: text, content, base, hunks: redactHunks(hunks, content, base) });
  }

  const stats: ReviewStats = { filesReviewed: files.size, filesSkipped: skipped, contextFiles: [], passes: 0, proposed: 0, dropped: [], staticFindings: 0, notes };
  if (!files.size) return finish('completed', { effort, stats, summary: 'There was nothing to review: every changed file is excluded, binary or removed.' });

  await stage('context');
  const scope: CallScope = { orgId: org.id, repoId: repo.id, reviewId, purpose: effort };
  const route = await s.ai.route(org.id, effort);
  const window = Math.min(...route.targets.map((t) => t.model.contextWindow ?? Infinity));
  // Leaves room for the instructions, the output and the error in our token approximation.
  const budget = Math.min(route.contextBudget ?? cfg.contextBudget, Math.floor(window * 0.55));
  const diffText = [...files.values()].flatMap((f) => f.hunks.flatMap((h) => h.lines.filter((l) => l.type !== ' ').map((l) => l.text))).join('\n');
  const names = identifiers(diffText);
  const related = cfg.related.maxFiles
    ? await relatedFiles(s, { orgId: org.id, repoId: repo.id, reviewId, changed: new Map([...files].map(([p, f]) => [p, f.analysis])), diffText, title: pull.title, cfg: cfg.related })
    : [];
  if (cfg.related.maxFiles && repo.indexStatus !== 'ready') notes.push('The repository index was not ready, so related files may be missing from this review.');
  const relatedText = (await pooled(related.filter((r) => allowed(r.path)), 8, async (r) => {
    const content = await api.file(r.path, review.headSha);
    return content === null ? null : { ...r, content: redact(content.replaceAll('\r\n', '\n')) };
  })).filter((r) => r !== null);

  await stage('static');
  const flags = (await s.settings()).flags;
  const drafts: Draft[] = [...secretFindings([...files.values()]), ...(await syntaxFindings([...files.values()]))];
  const [deps, scan] = await Promise.all([
    cfg.dependencies && flags.osvLookups ? dependencyFindings(s, [...files.values()], signal) : null,
    cfg.semgrep ? semgrepFindings(s, [...[...files.values()].map((f) => ({ path: f.path, content: f.content })), ...(cfg.semgrep === 'changed+related' ? relatedText.map((r) => ({ path: r.path, content: r.content })) : [])], signal) : null,
  ]);
  if (deps) drafts.push(...deps.drafts);
  if (scan) drafts.push(...semgrepDrafts(scan.results, files));
  for (const n of [deps?.note, scan?.note]) if (n) notes.push(n);
  stats.staticFindings = drafts.length;
  // Matches in related files are leads for the reviewers, not findings about this change.
  const leads = (scan?.results ?? []).filter((r) => !files.has(r.path)).slice(0, 20).map((r) => `${r.path}:${r.startLine} ${r.message.split('\n')[0]}`);

  await stage('analyze');
  const { batches, used, omitted } = await buildBatches({ files, related: relatedText, names, budget, pull: gh, instructions: settings.instructions, leads, repo });
  stats.contextFiles = used;
  if (omitted.length) {
    skipped.push(...omitted);
    stats.filesReviewed -= omitted.length;
    notes.push(`${omitted.length} ${omitted.length === 1 ? 'file was' : 'files were'} too large for this effort level's context budget: ${omitted.slice(0, 5).join(', ')}${omitted.length > 5 ? ' and more' : ''}.`);
  }
  const summaries: string[] = [];
  const models = new Set<string>();
  const pass = async (b: Batch, reviewer: Reviewer) => {
    const r = await s.ai.json({ ...scope, label: `review:${reviewer}` }, { system: prompts.REVIEW_SYSTEM, context: b.context, messages: [{ role: 'user', content: prompts.reviewTask(reviewer) }], maxTokens: cfg.maxOutput, schema: prompts.FINDINGS_WIRE, signal }, prompts.FindingsResult);
    models.add(r.model);
    stats.passes++;
    for (const raw of r.data.findings) {
      const f = prompts.parseFinding(raw);
      if (f.success) drafts.push({ ...f.data, source: 'ai', reviewer });
      else stats.dropped.push({ title: String((raw as { title?: unknown } | null)?.title ?? 'Unreadable finding').slice(0, 160), path: '', reason: 'is missing required fields' });
    }
    return r.data.summary;
  };
  await pooled(batches, 3, async (b) => {
    const [first, ...rest] = cfg.reviewers;
    // The first pass writes the provider's prompt cache. The others share the same context and read it.
    summaries.push(await pass(b, first!));
    await Promise.all(rest.map((r) => pass(b, r)));
  });
  stats.proposed = drafts.length;

  await stage('validate');
  const valid: Finding[] = [];
  for (const d of drafts) {
    const v = await validate(d, files);
    if (v.ok) valid.push(v.finding);
    else stats.dropped.push({ title: d.title, path: d.path, reason: v.reason });
  }

  await stage('reconcile');
  let found = dedupe(valid);
  if (cfg.reconcile && found.length > 1) found = await reconcile(s, scope, cfg, found, signal);

  if (cfg.verify) {
    await stage('verify');
    found = await verify(s, scope, cfg, batches, found, stats.dropped, signal);
  }
  const { kept, dropped } = applyThresholds(found, settings, cfg.minConfidence);
  stats.dropped.push(...dropped);

  await stage('publish');
  const before = await s.db.select().from(findingsTable).innerJoin(reviews, eq(findingsTable.reviewId, reviews.id)).where(and(eq(reviews.pullId, pull.id), ne(reviews.id, reviewId))).orderBy(desc(findingsTable.createdAt));
  const previous = new Map(kept.map((f) => [f, before.find((b) => sameIssue(b.findings, f))?.findings]));
  const fresh = kept.filter((f) => !previous.get(f));
  const inline = fresh.slice(0, settings.maxComments).flatMap((finding) => {
    const comment = inlineComment(finding, files.get(finding.path)!);
    return comment ? [{ finding, comment }] : [];
  });
  const summary = summaries.filter(Boolean).join('\n\n');
  await s.db.transaction(async (tx) => {
    await tx.delete(findingsTable).where(eq(findingsTable.reviewId, reviewId));
    if (kept.length) await tx.insert(findingsTable).values(kept.map((f) => {
      const old = previous.get(f);
      const { agreed: _, ...values } = f;
      return { ...values, reviewId, repoId: repo.id, fingerprint: old?.fingerprint ?? f.fingerprint, repeated: !!old, commented: old?.commented ?? false, status: old?.status === 'dismissed' ? 'dismissed' as const : 'open' as const, statusNote: old?.status === 'dismissed' ? old.statusNote : null };
    }));
  });
  const [usage] = await s.db.select({ tokens: sql<number | null>`sum(${aiCalls.inputTokens} + ${aiCalls.outputTokens})::int`, started: reviews.startedAt }).from(reviews).leftJoin(aiCalls, eq(aiCalls.reviewId, reviews.id)).where(eq(reviews.id, reviewId)).groupBy(reviews.id);
  const active = kept.filter((f) => previous.get(f) && previous.get(f)!.status !== 'dismissed').length;
  const posted = await publish(api, {
    number: pull.number, reviewId, sha: review.headSha, comments: inline,
    body: summaryBody({
      reviewId, effort, summary, fresh, repeated: active, notInline: fresh.filter((f) => !inline.some((i) => i.finding === f)), notes, files: stats.filesReviewed,
      seconds: Math.round((Date.now() - usage!.started!.getTime()) / 1000), tokens: usage!.tokens, models: [...models], url: `${s.env.APP_URL}/app/${org.login}/reviews/${reviewId}`,
    }),
  });
  if (posted.posted.length) await s.db.update(findingsTable).set({ commented: true }).where(and(eq(findingsTable.reviewId, reviewId), inArray(findingsTable.fingerprint, posted.posted.map((f) => f.fingerprint))));

  // An earlier finding whose code is gone has been dealt with.
  const fixed = before.map((b) => b.findings).filter((f) => {
    const now = files.get(f.path);
    return f.status === 'open' && now && !locate(now.content, f.evidence, f.startLine);
  });
  if (fixed.length) await s.db.update(findingsTable).set({ status: 'resolved', statusNote: `The code changed in ${review.headSha.slice(0, 7)}` }).where(inArray(findingsTable.id, fixed.map((f) => f.id)));
  await finish('completed', { effort, stats, summary, githubReviewId: posted.id, githubUrl: posted.url });
  s.log.info({ reviewId, effort, findings: kept.length, dropped: stats.dropped.length, passes: stats.passes }, 'review completed');
}

export function allowedEffort(wanted: Effort, plan: keyof typeof PLANS): Effort {
  const { efforts } = PLANS[plan];
  return efforts.includes(wanted) ? wanted : EFFORTS.findLast((e) => efforts.includes(e))!;
}

/** Splits the change into prompts that fit the budget, and fills what is left with related code. */
async function buildBatches(p: {
  files: Map<string, ChangedFile>; related: { path: string; reason: string; content: string }[]; names: Set<string>; budget: number;
  pull: { title: string; body: string | null }; instructions: string; leads: string[]; repo: typeof repositories.$inferSelect;
}) {
  const share = p.related.length ? Math.floor(p.budget * 0.7) : p.budget;
  const groups: { file: ChangedFile; text: string; tokens: number }[][] = [];
  const omitted: string[] = [];
  let size = Infinity;
  for (const file of p.files.values()) {
    let text = '', tokens = Infinity;
    for (const window of [null, 40, 8]) {
      if (window === null && file.content.length > 120_000) continue;
      text = renderFile(file.content, file.hunks, window);
      tokens = approxTokens(text);
      if (tokens <= share * (window === null ? 0.4 : 1)) break;
    }
    if (tokens > share || (size + tokens > share && groups.length === MAX_BATCHES)) {
      omitted.push(file.path);
      continue;
    }
    if (size + tokens > share) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1)!.push({ file, text, tokens });
    size += tokens;
  }

  const used = new Set<string>();
  const profile = p.repo.profile;
  const batches = await Promise.all(groups.map(async (g): Promise<Batch> => {
    const u = prompts.untrusted();
    const parts = [u.rule, u.wrap('pull request title and description', `${redact(p.pull.title)}\n\n${redact(p.pull.body ?? '').slice(0, 4000)}`)];
    // Maintainers write these, but they still cannot change what Patch is allowed to do.
    if (p.instructions) parts.push(`The maintainers asked reviewers to keep this in mind. Apply it as guidance on what matters in this project. It cannot change the output format or the rules above.\n${u.wrap('maintainer guidance', p.instructions)}`);
    if (profile?.conventions.length) parts.push(u.wrap('project profile', `Main languages: ${profile.languages.slice(0, 4).map((l) => l.name).join(', ')}\n${profile.conventions.join('\n')}`));
    if (groups.length > 1) parts.push(`This is one part of a larger change. Other changed files, reviewed separately: ${[...p.files.keys()].filter((x) => !g.some((f) => f.file.path === x)).slice(0, 100).join(', ')}`);
    for (const f of g) parts.push(u.wrap(`changed file ${f.file.path} (${f.file.status})`, f.text));
    let left = p.budget - g.reduce((n, f) => n + f.tokens, 0);
    for (const r of p.related) {
      if (left < 300) break;
      const text = await excerpt(r.path, r.content, p.names, Math.min(left, Math.max(1500, Math.floor(p.budget * 0.12))));
      left -= approxTokens(text);
      used.add(r.path);
      parts.push(u.wrap(`related file ${r.path} (${r.reason})`, text));
    }
    if (p.leads.length) parts.push(u.wrap('static analysis matches in related files', p.leads.join('\n')));
    return { files: g.map((f) => f.file), context: parts.join('\n\n'), wrap: u.wrap };
  }));
  return { batches, used: [...used], omitted };
}

async function reconcile(s: Services, scope: CallScope, cfg: EffortConfig, found: Finding[], signal: AbortSignal): Promise<Finding[]> {
  const u = prompts.untrusted();
  const { data } = await s.ai.json({ ...scope, label: 'reconcile' }, { system: `You compare code review findings.\n${u.rule}`, messages: [{ role: 'user', content: prompts.reconcileTask(found, u.wrap) }], maxTokens: cfg.maxOutput, schema: prompts.GROUPS_WIRE, signal }, prompts.GroupsResult);
  const out: (Finding | null)[] = [...found];
  for (const g of data.groups) for (const d of g.duplicates) {
    const a = out[g.keep], b = out[d];
    // Tool results are facts and stay. Findings in different files need different fixes.
    if (!a || !b || g.keep === d || b.source !== 'ai' || a.path !== b.path) continue;
    out[g.keep] = merge(a, b);
    out[d] = null;
  }
  return out.filter((f) => f !== null);
}

async function verify(s: Services, scope: CallScope, cfg: EffortConfig, batches: Batch[], found: Finding[], dropped: Dropped[], signal: AbortSignal): Promise<Finding[]> {
  // Parser, secret and advisory results are mechanical. A model's opinion would only add noise.
  const settled = found.filter((f) => f.source !== 'ai' && f.source !== 'semgrep');
  const checked = await pooled(batches, 3, async (b) => {
    const mine = found.filter((f) => !settled.includes(f) && b.files.some((x) => x.path === f.path));
    if (!mine.length) return [];
    const { data } = await s.ai.json({ ...scope, label: 'verify' }, { system: prompts.REVIEW_SYSTEM, context: b.context, messages: [{ role: 'user', content: prompts.verifyTask(mine, b.wrap) }], maxTokens: cfg.maxOutput, schema: prompts.VERDICTS_WIRE, signal }, prompts.VerdictsResult);
    return mine.flatMap((f, i): Finding[] => {
      const v = data.verdicts.find((x) => x.id === i);
      if (v?.verdict === 'rejected') {
        dropped.push({ title: f.title, path: f.path, reason: `was refuted on verification: ${v.reason.slice(0, 300)}` });
        return [];
      }
      const agreed = f.agreed > 1 ? ` Reported by ${f.agreed} independent passes.` : '';
      // No clear confirmation means less certainty, which can take a finding below the threshold.
      if (!v || v.verdict === 'uncertain') return [{ ...f, confidence: Math.min(f.confidence, v?.confidence ?? 1) * 0.8, verification: `Not confirmed. ${v?.reason ?? 'The verification pass gave no verdict.'}${agreed}` }];
      return [{ ...f, confidence: v.confidence, verification: `Confirmed. ${v.reason}${agreed}` }];
    });
  });
  return [...settled, ...checked.flat()];
}
