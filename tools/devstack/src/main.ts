// `pnpm dev:stack`: the whole product on one machine, with no accounts and no Docker.
// GitHub and the AI model are simulated. Everything else is the production code.
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { buildApp } from '@patch/api';
import { loadEnv } from '@patch/core';
import { aiModels, aiProviders, settings } from '@patch/db';
import { testDb } from '@patch/db/testing';
import { Services } from '@patch/engine';
import { startWorker } from '@patch/worker';
import { pino } from 'pino';
import { RedisMemoryServer } from 'redis-memory-server';
import { GitHubSim } from './github-sim.ts';
import { modelSim, SIM_EMBEDDING, SIM_MODEL } from './model-sim.ts';
import { BASE_FILES, BROKEN_FILES, seed } from './seed.ts';

const WEB = Number(process.env.WEB_PORT ?? 3000), API = 4000, GITHUB = 4010, MODEL = 4011;
const appUrl = `http://localhost:${WEB}`;
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const gh = { appId: '7', slug: 'patch-dev', clientId: 'dev-client', clientSecret: randomBytes(16).toString('hex'), webhookSecret: randomBytes(16).toString('hex') };

const [database, redis] = await Promise.all([testDb(), RedisMemoryServer.create()]);
const redisUrl = `redis://${await redis.getHost()}:${await redis.getPort()}`;
const sim = new GitHubSim({ ...gh, privateKey, appUrl });
const { dev, orders } = await seed(sim);
sim.onOpenExample = async () => {
  const open = orders.pulls.find((p) => p.title === 'Add order discounts' && p.state === 'open');
  if (!open) return sim.openPull(orders, dev, { title: 'Add order discounts', body: 'Adds a percentage discount to the order total and moves the customer lookup inline.', head: `discounts-${orders.pulls.length + 1}`, files: BROKEN_FILES });
  await sim.pushTo(orders, open, { ...BROKEN_FILES, 'src/orders.ts': BASE_FILES['src/orders.ts']! });
  return open;
};
const model = modelSim();
const [githubUrl, modelUrl] = await Promise.all([sim.listen(GITHUB), model.listen(MODEL)]);

const env = loadEnv({
  NODE_ENV: 'development', PATCH_DEV_MODE: 'true', APP_URL: appUrl, DATABASE_URL: 'in-process', REDIS_URL: redisUrl, PATCH_ENCRYPTION_KEY: randomBytes(32).toString('base64'), PATCH_ADMIN_GITHUB_IDS: String(dev.id),
  GITHUB_APP_ID: gh.appId, GITHUB_APP_SLUG: gh.slug, GITHUB_CLIENT_ID: gh.clientId, GITHUB_CLIENT_SECRET: gh.clientSecret, GITHUB_PRIVATE_KEY: privateKey, GITHUB_WEBHOOK_SECRET: gh.webhookSecret, GITHUB_WEB_URL: githubUrl, GITHUB_API_URL: githubUrl,
  ANALYZER_URL: process.env.ANALYZER_URL, ANALYZER_TOKEN: process.env.ANALYZER_TOKEN, LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn', API_PORT: String(API),
});
const log = pino({ level: env.LOG_LEVEL });
const services = new Services(env, database.db, log);
// The simulated model belongs to the platform, so it has to be shared. The browser tests open pages faster than a person does.
await database.db.insert(settings).values({ key: 'platform', value: { flags: { sharedModels: true }, rateLimits: { apiPerMinute: 3000 } } });
const [provider] = await database.db.insert(aiProviders).values({ kind: 'custom', name: 'Local simulator', baseUrl: modelUrl, allowPrivateNetwork: true }).returning();
await database.db.insert(aiModels).values([{ providerId: provider!.id, model: SIM_MODEL, kind: 'chat' }, { providerId: provider!.id, model: SIM_EMBEDDING, kind: 'embedding' }]);
const [api, worker] = await Promise.all([buildApp(services, log), startWorker(services)]);
await api.listen({ host: '127.0.0.1', port: API });

// WEB_MODE=start serves the production build, which the end-to-end tests use.
const web = spawn(`pnpm --filter @patch/web ${process.env.WEB_MODE === 'start' ? 'start' : 'dev'} --hostname localhost --port ${WEB}`, { shell: true, stdio: 'inherit', env: { ...process.env, API_INTERNAL_URL: `http://127.0.0.1:${API}` } });
console.log(`
  Patch (development mode)   ${appUrl}
  Simulated GitHub           ${githubUrl}   open or update the example pull request here

  Nothing here talks to GitHub or to an AI provider. Data is kept in memory and is gone when this stops.
`);

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  // The shell is the direct child, so on Windows the server below it needs the tree option.
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(web.pid), '/t', '/f']);
  else web.kill();
  await worker.close(2000);
  await Promise.allSettled([api.close(), sim.app.close(), model.app.close()]);
  await services.close();
  await Promise.allSettled([database.close(), redis.stop()]);
  process.exit(0);
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
web.on('exit', () => void stop());
