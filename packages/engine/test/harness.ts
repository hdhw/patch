import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { loadEnv } from '@patch/core';
import { aiModels, aiProviders, eq, organizations, repositories, settings, users } from '@patch/db';
import { testDb } from '@patch/db/testing';
import { GitHubSim } from '@patch/devstack/github';
import { modelSim, SIM_EMBEDDING, SIM_MODEL } from '@patch/devstack/model';
import { seed } from '@patch/devstack/seed';
import { inject } from 'vitest';
import { applyDelivery, HANDLED, indexRepo, runReview, Services } from '../src/index.ts';
import { webhookDeliveries } from '@patch/db';

/** Real Postgres (in process), real Redis, and the simulators for GitHub and the model. */
export async function harness(extra: Record<string, string> = {}) {
  const t = await testDb();
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const gh = { appId: '7', slug: 'patch-dev', clientId: 'cid', clientSecret: 'csecret', webhookSecret: randomBytes(16).toString('hex') };
  const sim = new GitHubSim({ ...gh, privateKey, appUrl: 'http://127.0.0.1:1' });
  const model = modelSim();
  const [githubUrl, modelUrl] = await Promise.all([sim.listen(), model.listen()]);
  // Test files run in parallel, and one starts a real worker, so each gets its own Redis database.
  const redisUrl = `${inject('redisUrl')}/${(Number(process.env.VITEST_POOL_ID ?? 0) % 15) + 1}`;
  const env = loadEnv({
    NODE_ENV: 'test', PATCH_DEV_MODE: 'true', APP_URL: 'http://localhost:3000', DATABASE_URL: 'unused', REDIS_URL: redisUrl, PATCH_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    GITHUB_APP_ID: gh.appId, GITHUB_APP_SLUG: gh.slug, GITHUB_CLIENT_ID: gh.clientId, GITHUB_CLIENT_SECRET: gh.clientSecret, GITHUB_PRIVATE_KEY: privateKey, GITHUB_WEBHOOK_SECRET: gh.webhookSecret,
    GITHUB_WEB_URL: githubUrl, GITHUB_API_URL: githubUrl, OSV_URL: 'http://127.0.0.1:1', ...extra,
  });
  const quiet = () => {};
  const s = new Services(env, t.db, { info: quiet, warn: quiet, error: quiet });
  await s.redis.flushdb();
  const world = await seed(sim);
  // Deliveries go straight to the handler, which is what the queue does after the API has stored them.
  sim.deliver = async (event, payload, o = {}) => {
    const id = o.id ?? crypto.randomUUID();
    if (HANDLED.has(event)) {
      await t.db.insert(webhookDeliveries).values({ id, source: 'github', event, payload: payload as Record<string, unknown> });
      await applyDelivery(s, id);
    }
    return new Response();
  };
  // The simulated model belongs to the platform, so it has to be shared.
  await t.db.insert(settings).values({ key: 'platform', value: { flags: { sharedModels: true } } });
  const [provider] = await t.db.insert(aiProviders).values({ kind: 'custom', name: 'Simulator', baseUrl: modelUrl, allowPrivateNetwork: true }).returning();
  await t.db.insert(aiModels).values([{ providerId: provider!.id, model: SIM_MODEL, kind: 'chat' }, { providerId: provider!.id, model: SIM_EMBEDDING, kind: 'embedding' }]);
  const acme = sim.account('acme', 'Organization');
  const installation = sim.install(acme, [world.orders, world.vault]);
  await sim.deliverInstallation(installation, world.dev);
  const [org] = await t.db.select().from(organizations);
  const repo = async () => (await t.db.select().from(repositories).where(eq(repositories.githubId, world.orders.id)))[0]!;
  const user = async (a: { id: number; login: string }) => (await t.db.insert(users).values({ githubId: a.id, login: a.login }).returning())[0]!;
  return {
    s, db: t.db, sim, model, world, installation, orgId: org!.id, repo, user, index: async () => indexRepo(s, (await repo()).id), run: (id: string) => runReview(s, id),
    close: async () => { await s.close(); await Promise.all([sim.app.close(), model.app.close()]); await t.close(); },
  };
}
