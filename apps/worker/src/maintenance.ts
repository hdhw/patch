import { PLANS } from '@patch/core';
import { aiCalls, and, auditLogs, conversations, eq, healthChecks, inArray, lt, ne, notInArray, organizations, pullRequests, repositories, reviewLedger, reviews, sessions, sql, webhookDeliveries } from '@patch/db';
import { checkHealth, type QueueName, type Services } from '@patch/engine';

const ago = (ms: number) => new Date(Date.now() - ms);
const MINUTE = 60_000, DAY = 86_400_000;

/** Runs every minute on one worker. */
export async function maintenance(s: Services) {
  await s.db.insert(healthChecks).values((await checkHealth(s)).map((c) => ({ component: c.component, ok: c.ok, latencyMs: c.latencyMs })));
  await recover(s);
  if (await s.redis.set('patch:retention', '1', 'EX', 3600, 'NX')) await retention(s);
}

/** Work is recorded in Postgres before it is queued. Whatever has no live job gets one. */
export async function recover(s: Services, olderThanMs = 2 * MINUTE) {
  const live = async (queue: QueueName, id: string) => {
    const job = await s.queues[queue].getJob(id);
    const state = await job?.getState();
    if (state && state !== 'completed' && state !== 'failed' && state !== 'unknown') return true;
    // A finished job would block its ID.
    await job?.remove();
    return false;
  };
  const cutoff = ago(olderThanMs);
  const deliveries = await s.db.select({ id: webhookDeliveries.id }).from(webhookDeliveries).where(and(eq(webhookDeliveries.status, 'received'), eq(webhookDeliveries.source, 'github'), lt(webhookDeliveries.receivedAt, cutoff))).orderBy(webhookDeliveries.receivedAt).limit(500);
  for (const { id } of deliveries) if (!(await live('webhooks', `wh-${id.replaceAll(':', '-')}`))) await s.enqueueWebhook(id);
  const waiting = await s.db.select({ id: reviews.id }).from(reviews).where(and(inArray(reviews.status, ['queued', 'running']), lt(reviews.createdAt, cutoff))).limit(500);
  for (const { id } of waiting) if (!(await live('reviews', `rv-${id}`))) await s.enqueueReview(id);
  const indexing = await s.db.select({ id: repositories.id }).from(repositories).where(and(inArray(repositories.indexStatus, ['queued', 'running']), eq(repositories.enabled, true))).limit(500);
  for (const { id } of indexing) if (!(await live('index', `ix-${id}`))) await s.enqueueIndex(id);
}

export async function retention(s: Services) {
  for (const org of await s.db.select({ id: organizations.id, plan: organizations.plan, days: organizations.retentionDays }).from(organizations)) {
    const cutoff = ago(Math.min(org.days ?? Infinity, PLANS[org.plan].retentionDays) * DAY);
    const mine = sql`(select id from repositories where org_id = ${org.id})`;
    // Findings and fixes go with their review.
    await s.db.delete(reviews).where(and(eq(reviews.orgId, org.id), lt(reviews.createdAt, cutoff), notInArray(reviews.status, ['queued', 'running'])));
    await s.db.delete(conversations).where(and(sql`${conversations.repoId} in ${mine}`, lt(conversations.updatedAt, cutoff)));
    await s.db.delete(pullRequests).where(and(sql`${pullRequests.repoId} in ${mine}`, ne(pullRequests.state, 'open'), lt(pullRequests.updatedAt, cutoff), sql`not exists (select 1 from reviews r where r.pull_id = ${pullRequests.id})`));
  }
  await s.db.delete(webhookDeliveries).where(lt(webhookDeliveries.receivedAt, ago(30 * DAY)));
  await s.db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  await s.db.delete(healthChecks).where(lt(healthChecks.checkedAt, ago(91 * DAY)));
  await s.db.delete(reviewLedger).where(lt(reviewLedger.createdAt, ago(62 * DAY)));
  await s.db.delete(aiCalls).where(lt(aiCalls.createdAt, ago(730 * DAY)));
  await s.db.delete(auditLogs).where(lt(auditLogs.createdAt, ago(730 * DAY)));
}
