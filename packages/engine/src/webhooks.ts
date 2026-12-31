import { mergeSettings, redact, safeError } from '@patch/core';
import { and, eq, inArray, organizations, pullRequests, repositories, reviews, sessions, users, webhookDeliveries } from '@patch/db';
import type { GhPull } from '@patch/github';
import { z } from 'zod';
import { claimOwnership, upsertOrg, upsertRepos } from './access.ts';
import { createReview, ReviewRefused } from './create-review.ts';
import type { Services } from './services.ts';

const Repo = z.object({ id: z.number(), full_name: z.string(), private: z.boolean(), default_branch: z.string().optional() });
const Account = z.object({ id: z.number(), login: z.string(), avatar_url: z.string(), type: z.enum(['User', 'Organization']) });
const Installation = z.object({ id: z.number(), account: Account, permissions: z.record(z.string(), z.string()), suspended_at: z.string().nullish() });
const Payload = z.object({
  action: z.string().optional(),
  sender: z.object({ id: z.number() }).optional(),
  installation: z.object({ id: z.number() }).loose().optional(),
  repositories: z.array(Repo).optional(),
  repositories_added: z.array(Repo).optional(),
  repositories_removed: z.array(z.object({ id: z.number() })).optional(),
  repository: Repo.optional(),
  ref: z.string().optional(),
  pull_request: z.custom<GhPull>((v) => typeof v === 'object' && v !== null && 'head' in v && 'number' in v).optional(),
});

/** The events Patch acts on. Others are acknowledged without being stored. */
export const HANDLED = new Set(['installation', 'installation_repositories', 'repository', 'push', 'pull_request', 'github_app_authorization']);

export async function applyDelivery(s: Services, id: string) {
  const [d] = await s.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id));
  if (!d || d.status !== 'received') return;
  const handled = await handle(s, d.event, Payload.parse(d.payload));
  // The payload can contain code and names, and nothing needs it once it has been applied.
  await s.db.update(webhookDeliveries).set({ status: handled ? 'processed' : 'ignored', payload: null, processedAt: new Date(), error: null }).where(eq(webhookDeliveries.id, id));
}
export const failDelivery = (s: Services, id: string, e: unknown, final: boolean) =>
  s.db.update(webhookDeliveries).set({ error: safeError(e), ...(final ? { status: 'failed' as const, processedAt: new Date() } : {}) }).where(eq(webhookDeliveries.id, id));

async function handle(s: Services, event: string, p: z.infer<typeof Payload>): Promise<boolean> {
  const { action } = p;
  if (event === 'github_app_authorization' && action === 'revoked' && p.sender) {
    const [u] = await s.db.update(users).set({ githubToken: null }).where(eq(users.githubId, p.sender.id)).returning({ id: users.id });
    if (u) await s.db.delete(sessions).where(eq(sessions.userId, u.id));
    return true;
  }
  if (event === 'installation') {
    const i = Installation.parse(p.installation);
    if (action === 'deleted') {
      await removeInstallation(s, i.id);
      return true;
    }
    const org = await upsertOrg(s.db, i, action === 'created' ? p.sender?.id : undefined);
    // The installer may have signed in before this event arrived.
    if (action === 'created' && p.sender) await claimOwnership(s.db, org.id, p.sender.id);
    if (action === 'created') for (const r of await upsertRepos(s.db, org.id, p.repositories ?? [])) await s.enqueueIndex(r.id);
    return true;
  }

  const [org] = p.installation ? await s.db.select().from(organizations).where(eq(organizations.installationId, p.installation.id)) : [];
  if (!org) return false;
  if (event === 'installation_repositories') {
    for (const r of await upsertRepos(s.db, org.id, p.repositories_added ?? [])) await s.enqueueIndex(r.id);
    const removed = (p.repositories_removed ?? []).map((r) => r.id);
    if (removed.length) await s.db.delete(repositories).where(and(eq(repositories.orgId, org.id), inArray(repositories.githubId, removed)));
    return true;
  }

  const [repo] = p.repository ? await s.db.select().from(repositories).where(and(eq(repositories.githubId, p.repository.id), eq(repositories.orgId, org.id))) : [];
  if (!repo || !p.repository) return false;
  if (event === 'repository') {
    if (action === 'deleted' || action === 'transferred') await s.db.delete(repositories).where(eq(repositories.id, repo.id));
    else await s.db.update(repositories).set({ fullName: p.repository.full_name, private: p.repository.private, ...(p.repository.default_branch ? { defaultBranch: p.repository.default_branch } : {}) }).where(eq(repositories.id, repo.id));
    return true;
  }
  if (!repo.enabled) return false;
  if (event === 'push') {
    if (p.ref !== `refs/heads/${p.repository.default_branch ?? repo.defaultBranch}`) return false;
    await s.enqueueIndex(repo.id);
    return true;
  }
  if (event === 'pull_request' && p.pull_request) {
    const pull = await upsertPull(s, repo.id, p.pull_request);
    if (pull.state !== 'open') {
      await s.db.update(reviews).set({ status: 'cancelled', stage: null, finishedAt: new Date(), error: 'The pull request was closed' }).where(and(eq(reviews.pullId, pull.id), inArray(reviews.status, ['queued', 'running'])));
      return true;
    }
    if (!['opened', 'synchronize', 'reopened', 'ready_for_review'].includes(action ?? '') || !org.installationId) return true;
    // Read from the base branch, so a pull request cannot change how it is reviewed.
    const source = await s.repo(repo, org.installationId).file('.patch.yml', p.pull_request.base.sha);
    const { settings } = mergeSettings(repo.settings, source);
    if (settings.autoReview && (!pull.draft || settings.reviewDrafts))
      await createReview(s, { pullId: pull.id, trigger: 'webhook', effort: settings.effort }).catch((e: unknown) => {
        if (!(e instanceof ReviewRefused)) throw e;
      });
    return true;
  }
  return false;
}

/** Deletes every repository of the installation, with all data derived from its code. */
export async function removeInstallation(s: Services, installationId: number) {
  const [org] = await s.db.update(organizations).set({ installationId: null, permissions: {} }).where(eq(organizations.installationId, installationId)).returning();
  if (org) await s.db.delete(repositories).where(eq(repositories.orgId, org.id));
}

export async function upsertPull(s: Services, repoId: string, g: GhPull) {
  const values = {
    title: redact(g.title).slice(0, 500), author: g.user?.login ?? 'ghost', state: g.merged_at ? 'merged' as const : g.state, draft: g.draft ?? false, headSha: g.head.sha, headRef: g.head.ref, baseRef: g.base.ref,
    fromFork: g.head.repo?.id !== g.base.repo.id, openedAt: new Date(g.created_at), updatedAt: new Date(g.updated_at),
    // The list endpoint leaves these out; keep what an earlier event stored.
    ...(g.additions === undefined ? {} : { additions: g.additions, deletions: g.deletions, changedFiles: g.changed_files }),
  };
  const [row] = await s.db.insert(pullRequests).values({ repoId, number: g.number, ...values }).onConflictDoUpdate({ target: [pullRequests.repoId, pullRequests.number], set: values }).returning();
  return row!;
}
