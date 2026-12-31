import { AiRouter } from '@patch/ai';
import { type Env, PlatformSettings, SecretBox } from '@patch/core';
import { type Db, eq, settings } from '@patch/db';
import { GitHubApp, RepoApi } from '@patch/github';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export interface Log { info(o: object, m: string): void; warn(o: object, m: string): void; error(o: object, m: string): void }

export const QUEUES = ['webhooks', 'reviews', 'index', 'maintenance'] as const;
export type QueueName = (typeof QUEUES)[number];

const attempts: Record<QueueName, number> = { webhooks: 5, reviews: 3, index: 3, maintenance: 1 };

/** Everything the API and the worker share. */
export class Services {
  readonly env: Env;
  readonly db: Db;
  readonly redis: Redis;
  readonly log: Log;
  readonly box: SecretBox;
  readonly github: GitHubApp;
  readonly ai: AiRouter;
  readonly queues: Record<QueueName, Queue>;
  #settings: { value: PlatformSettings; at: number } | undefined;

  constructor(env: Env, db: Db, log: Log) {
    this.env = env;
    this.db = db;
    this.log = log;
    // BullMQ needs unlimited retries per request to ride out a Redis restart.
    this.redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
    this.redis.on('error', (e) => log.error({ err: e.message }, 'redis connection error'));
    this.box = new SecretBox(env.PATCH_ENCRYPTION_KEY);
    this.github = new GitHubApp(env);
    this.ai = new AiRouter(db, this.redis, this.box, async () => (await this.settings()).flags.sharedModels);
    this.queues = Object.fromEntries(QUEUES.map((name) => [name, new Queue(name, {
      connection: this.redis,
      prefix: 'patch',
      defaultJobOptions: { attempts: attempts[name], backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: { age: 86_400, count: 1000 }, removeOnFail: { age: 14 * 86_400, count: 2000 } },
    })])) as Record<QueueName, Queue>;
  }

  repo(r: { fullName: string }, installationId: number) {
    return new RepoApi(this.github.installation(installationId), r.fullName);
  }

  /** Cached for ten seconds, so a changed flag takes effect without a restart. */
  async settings(): Promise<PlatformSettings> {
    if (!this.#settings || Date.now() - this.#settings.at > 10_000) {
      const [row] = await this.db.select().from(settings).where(eq(settings.key, 'platform'));
      this.#settings = { value: PlatformSettings.parse(row?.value ?? {}), at: Date.now() };
    }
    return this.#settings.value;
  }
  forgetSettings() {
    this.#settings = undefined;
  }

  // The job ID is the row ID, so enqueueing the same work twice is harmless.
  enqueueWebhook(id: string) {
    return this.queues.webhooks.add('delivery', { id }, { jobId: `wh-${id.replaceAll(':', '-')}` });
  }
  enqueueReview(id: string, attempt = 0) {
    return this.queues.reviews.add('review', { id }, { jobId: attempt ? `rv-${id}-${attempt}` : `rv-${id}` });
  }
  enqueueIndex(repoId: string) {
    // Completed jobs would block their ID, so indexing removes them at once.
    return this.queues.index.add('index', { repoId }, { jobId: `ix-${repoId}`, removeOnComplete: true, removeOnFail: true });
  }

  async close() {
    await Promise.all(Object.values(this.queues).map((q) => q.close()));
    this.redis.disconnect();
  }
}
