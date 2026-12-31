import { randomBytes } from 'node:crypto';
import { REDACTED, redact, safeError } from '@patch/core';
import { and, eq, findings, fixes, inArray, organizations, pullRequests, repositories, sql } from '@patch/db';
import { GitHubError, type RepoApi } from '@patch/github';
import { z } from 'zod';
import { clampToHunk, parsePatch } from './diff.ts';
import { untrusted } from './prompts.ts';
import { clean, fence } from './publish.ts';
import { excerpt, identifiers } from './retrieve.ts';
import type { Services } from './services.ts';

/** A problem the user can act on. The message is shown as is. */
export class FixError extends Error {}

const Generated = z.object({ startLine: z.number().int().min(1), endLine: z.number().int().min(1), replacement: z.string().max(20_000), explanation: z.string().min(1).max(3000), possible: z.boolean() });
const GENERATED_WIRE = {
  type: 'object', additionalProperties: false, required: ['possible', 'startLine', 'endLine', 'replacement', 'explanation'],
  properties: { possible: { type: 'boolean' }, startLine: { type: 'integer' }, endLine: { type: 'integer' }, replacement: { type: 'string' }, explanation: { type: 'string' } },
};

/** Opens a fix for a finding: the reviewer's suggestion when there is one, otherwise a newly generated edit. */
export async function fixForFinding(s: Services, findingId: string) {
  const [row] = await s.db.select({ f: findings, repo: repositories, org: organizations, headSha: sql<string>`(select head_sha from reviews where id = ${findings.reviewId})`, pullId: sql<string>`(select pull_id from reviews where id = ${findings.reviewId})` })
    .from(findings).innerJoin(repositories, eq(findings.repoId, repositories.id)).innerJoin(organizations, eq(repositories.orgId, organizations.id)).where(eq(findings.id, findingId));
  if (!row) throw new FixError('Finding not found');
  const [existing] = await s.db.select().from(fixes).where(eq(fixes.findingId, findingId));
  if (existing) return existing;
  const { f, repo, org } = row;
  let edit = { startLine: f.startLine, endLine: f.endLine, original: f.original, replacement: f.suggestion ?? '', explanation: f.explanation };
  if (f.suggestion === null) {
    if (!org.installationId) throw new FixError('This repository is not connected');
    const content = await s.repo(repo, org.installationId).file(f.path, row.headSha);
    if (content === null) throw new FixError('The file no longer exists');
    const text = redact(content.replaceAll('\r\n', '\n'));
    const u = untrusted();
    const { data } = await s.ai.json({ orgId: org.id, repoId: repo.id, purpose: 'standard', label: 'fix' }, {
      system: `You write the smallest correct edit that resolves a code review finding. Change nothing else, keep the file's style, and do not invent helpers that are not in the file.\n${u.rule}`,
      messages: [{ role: 'user', content: `${u.wrap('finding', `${f.title}\n${f.description}\n${f.explanation}\nLines ${f.startLine}-${f.endLine}`)}\n\n${u.wrap(`file ${f.path}`, await excerpt(f.path, text, identifiers(f.original), 20_000))}\n\nReturn JSON {"possible", "startLine", "endLine", "replacement", "explanation"}. replacement takes the place of lines startLine to endLine exactly. If one edit in this file cannot fix the problem, set possible to false and say why in explanation.` }],
      maxTokens: 16_000, schema: GENERATED_WIRE,
    }, Generated);
    if (!data.possible) throw new FixError(`No single edit resolves this. ${data.explanation}`);
    const lines = text.split('\n');
    if (data.endLine < data.startLine || data.endLine > lines.length || data.endLine - data.startLine > 200) throw new FixError('The model proposed an edit outside the file. Try again.');
    edit = { ...data, original: lines.slice(data.startLine - 1, data.endLine).join('\n') };
    if (edit.original.includes(REDACTED) || edit.replacement.includes(REDACTED)) throw new FixError('This code contains a credential, so the fix has to be made by hand');
  }
  const [created] = await s.db.insert(fixes).values({ repoId: repo.id, findingId, pullId: row.pullId, path: f.path, baseSha: row.headSha, startLine: edit.startLine, endLine: edit.endLine, original: edit.original, replacement: edit.replacement, explanation: edit.explanation }).onConflictDoNothing().returning();
  return created ?? (await s.db.select().from(fixes).where(eq(fixes.findingId, findingId)))[0]!;
}

/** Swaps the original lines for the replacement, but only where the original text still stands. Keeps CRLF files CRLF. */
export function applyEdit(content: string, startLine: number, original: string, replacement: string): { content: string; startLine: number } | null {
  const lines = content.split('\n'), want = original.split('\n');
  const matches = (at: number) => want.every((w, i) => lines[at + i]?.replace(/\r$/, '') === w);
  let at = startLine - 1;
  if (!matches(at)) {
    const places = lines.flatMap((_, i) => (matches(i) ? [i] : []));
    // The code moved. Two identical places would mean guessing which one was approved.
    if (places.length !== 1) return null;
    at = places[0]!;
  }
  const cr = lines[at]!.endsWith('\r') ? '\r' : '';
  lines.splice(at, want.length, ...(replacement === '' ? [] : replacement.split('\n').map((l) => l + cr)));
  return { content: lines.join('\n'), startLine: at + 1 };
}

/** Runs only after a user approved this exact version. */
export async function applyFix(s: Services, p: { fixId: string; userId: string; userLogin: string; mode: 'suggestion' | 'branch'; version: number }) {
  // Claiming the row first means a double click applies the fix once.
  const [fix] = await s.db.update(fixes).set({ status: 'applying', mode: p.mode, approvedBy: p.userId, error: null, updatedAt: new Date() })
    .where(and(eq(fixes.id, p.fixId), eq(fixes.version, p.version), inArray(fixes.status, ['proposed', 'failed']))).returning();
  if (!fix) throw new FixError('This fix changed or was already handled. Reload and check it again.');
  try {
    const [row] = await s.db.select({ repo: repositories, org: organizations }).from(repositories).innerJoin(organizations, eq(repositories.orgId, organizations.id)).where(eq(repositories.id, fix.repoId));
    const [pull] = fix.pullId ? await s.db.select().from(pullRequests).where(eq(pullRequests.id, fix.pullId)) : [];
    if (!row?.repo.enabled || !row.org.installationId) throw new FixError('This repository is not connected');
    const api = s.repo(row.repo, row.org.installationId);
    const result = p.mode === 'suggestion' ? await suggest(api, fix, pull) : await branch(s, api, fix, row, pull, p.userLogin);
    const [done] = await s.db.update(fixes).set({ status: 'applied', updatedAt: new Date(), ...result }).where(eq(fixes.id, fix.id)).returning();
    return done!;
  } catch (e) {
    await s.db.update(fixes).set({ status: 'failed', error: safeError(e), updatedAt: new Date() }).where(eq(fixes.id, fix.id));
    if (e instanceof GitHubError && e.status === 403) throw new FixError('GitHub refused the request. Patch may be missing a permission on this repository.');
    throw e;
  }
}

type Fix = typeof fixes.$inferSelect;
type Pull = typeof pullRequests.$inferSelect;

async function suggest(api: RepoApi, fix: Fix, pull: Pull | undefined) {
  if (!pull) throw new FixError('A suggestion needs a pull request to comment on');
  const now = await api.pull(pull.number);
  if (now.state !== 'open') throw new FixError('The pull request is closed');
  const content = await api.file(fix.path, now.head.sha);
  const edit = content === null ? null : applyEdit(content, fix.startLine, fix.original, fix.replacement);
  if (!edit) throw new FixError('The code changed since this fix was written');
  const end = edit.startLine + fix.original.split('\n').length - 1;
  const file = (await api.pullFiles(pull.number)).find((f) => f.filename === fix.path);
  const hunk = file?.patch ? clampToHunk(parsePatch(file.patch), edit.startLine, end) : null;
  if (!hunk || hunk.start !== edit.startLine || hunk.end !== end) throw new FixError('GitHub only accepts suggestions on lines shown in the diff. Open a fix pull request instead.');
  const r = await api.createComment(pull.number, {
    commit_id: now.head.sha, path: fix.path, line: end, side: 'RIGHT', ...(edit.startLine < end ? { start_line: edit.startLine, start_side: 'RIGHT' as const } : {}),
    body: `${clean(fix.explanation)}\n\n${fence(fix.replacement, 'suggestion')}`,
  });
  return { resultUrl: r.html_url };
}

async function branch(s: Services, api: RepoApi, fix: Fix, row: { repo: typeof repositories.$inferSelect; org: typeof organizations.$inferSelect }, pull: Pull | undefined, approver: string) {
  if (row.org.permissions.contents !== 'write') throw new FixError('Creating a fix branch needs the "Contents: write" permission, which this installation has not granted');
  if (pull?.fromFork) throw new FixError('This pull request comes from a fork that Patch cannot write to. Post a suggestion instead.');
  const base = pull && pull.state === 'open' ? pull.headRef : row.repo.defaultBranch;
  const sha = await api.headOf(base);
  const content = await api.file(fix.path, sha);
  const edit = content === null ? null : applyEdit(content, fix.startLine, fix.original, fix.replacement);
  if (!edit) throw new FixError(`The code on ${base} differs from what this fix was written for`);
  const [finding] = fix.findingId ? await s.db.select({ title: findings.title }).from(findings).where(eq(findings.id, fix.findingId)) : [];
  const title = `Fix: ${clean(finding?.title ?? `update ${fix.path}`)}`.slice(0, 200);
  // Always a new branch. Nothing here can write to one that already exists.
  const name = `patch/fix-${fix.id.slice(0, 8)}-${randomBytes(2).toString('hex')}` as const;
  await api.createBranch(name, sha);
  await api.commitFile({ branch: name, path: fix.path, content: edit.content, message: title });
  const pr = await api.createPull({ title, head: name, base, body: `${clean(fix.explanation)}\n\nChanges \`${fix.path}\`. Written by Patch${fix.version > 1 ? ', edited' : ''} and approved by ${approver} in Patch. Review it like any other change.` });
  return { resultUrl: pr.html_url, branch: name };
}
