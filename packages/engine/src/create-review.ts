import { type Effort, PLANS } from '@patch/core';
import { and, eq, gte, inArray, isNull, or, organizations, pullRequests, repositories, reviewLedger, reviews, sql } from '@patch/db';
import { allowedEffort } from './review.ts';
import type { Services } from './services.ts';

export class ReviewRefused extends Error {}

export const monthStart = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
};
const COUNTED = ['queued', 'running', 'completed'] as const;

export async function reviewsThisMonth(db: Services['db'], orgId: string) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(reviewLedger).leftJoin(reviews, eq(reviewLedger.reviewId, reviews.id))
    .where(and(eq(reviewLedger.orgId, orgId), gte(reviewLedger.createdAt, monthStart()), or(isNull(reviews.id), inArray(reviews.status, [...COUNTED]))));
  return r!.n;
}

/** Queues a review for the pull request's current commit and stops older ones. */
export async function createReview(s: Services, p: { pullId: string; effort?: Effort } & ({ trigger: 'webhook' } | { trigger: 'manual'; userId: string })) {
  const review = await s.db.transaction(async (tx) => {
    const [row] = await tx.select({ pull: pullRequests, repo: repositories, org: organizations }).from(pullRequests).innerJoin(repositories, eq(pullRequests.repoId, repositories.id)).innerJoin(organizations, eq(repositories.orgId, organizations.id)).where(eq(pullRequests.id, p.pullId));
    if (!row) throw new ReviewRefused('Pull request not found');
    const { pull, repo, org } = row;
    if (!repo.enabled || !org.installationId || org.suspended || org.githubSuspended) throw new ReviewRefused('This repository is not connected');
    if (pull.state !== 'open') throw new ReviewRefused('This pull request is closed');
    // The lock makes counting and inserting one step, so parallel events cannot overrun the quota.
    await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, org.id)).for('update');
    const active = await tx.select().from(reviews).where(and(eq(reviews.pullId, pull.id), inArray(reviews.status, ['queued', 'running'])));
    if (active.some((r) => r.headSha === pull.headSha)) {
      if (p.trigger === 'manual') throw new ReviewRefused('A review of this commit is already in progress');
      return null;
    }
    const over = (await reviewsThisMonth(tx, org.id)) >= PLANS[org.plan].reviewsPerMonth;
    const message = `The ${PLANS[org.plan].name} plan's ${PLANS[org.plan].reviewsPerMonth} reviews for this month are used up`;
    if (over && p.trigger === 'manual') throw new ReviewRefused(message);
    if (active.length) await tx.update(reviews).set({ status: 'superseded', stage: null, finishedAt: new Date() }).where(inArray(reviews.id, active.map((r) => r.id)));
    const [created] = await tx.insert(reviews).values({
      orgId: org.id, repoId: repo.id, pullId: pull.id, headSha: pull.headSha, trigger: p.trigger, effort: allowedEffort(p.effort ?? repo.settings.effort, org.plan),
      requestedBy: p.trigger === 'manual' ? p.userId : null, ...(over ? { status: 'skipped' as const, error: message, finishedAt: new Date() } : {}),
    }).onConflictDoNothing().returning();
    if (created) await tx.insert(reviewLedger).values({ reviewId: created.id, orgId: org.id });
    return created ?? null;
  });
  // If this fails the row stays queued, and the maintenance sweep enqueues it.
  if (review?.status === 'queued') await s.enqueueReview(review.id);
  return review;
}
