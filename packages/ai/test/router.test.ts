import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SecretBox } from '@patch/core';
import { aiCalls, aiModels, aiProviders, eq, modelRoutes, organizations } from '@patch/db';
import { testDb } from '@patch/db/testing';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { AiRouter, NoModelError, providerContext } from '../src/index.ts';

let t: Awaited<ReturnType<typeof testDb>>, redis: Redis, server: Server, url: string, router: AiRouter, orgId: string;
let replies: Record<string, (string | number)[]> = {}, asked: string[] = [], active = 0, peak = 0, delay = 0, shared = true;
const box = new SecretBox(Buffer.alloc(32, 1).toString('base64'));

beforeAll(async () => {
  t = await testDb();
  redis = new Redis(inject('redisUrl'));
  server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const { model } = JSON.parse(raw) as { model: string };
    asked.push(model);
    peak = Math.max(peak, ++active);
    await new Promise((r) => setTimeout(r, delay));
    active--;
    const next = replies[model]?.shift() ?? '{"v":1}';
    if (typeof next === 'number') return void res.writeHead(next).end('{}');
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: next }, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 100 } })}\n\n`);
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  router = new AiRouter(t.db, redis, box, async () => shared);
});
afterAll(async () => { server.close(); redis.disconnect(); await t.close(); });
beforeEach(async () => {
  replies = {}; asked = []; peak = 0; delay = 0; shared = true;
  for (const table of [modelRoutes, aiCalls, aiProviders, organizations]) await t.db.delete(table);
  orgId = (await t.db.insert(organizations).values({ githubId: 1, login: 'a', type: 'User' }).returning())[0]!.id;
});

async function provider(models: string[], extra: Partial<typeof aiProviders.$inferInsert> = {}) {
  const [p] = await t.db.insert(aiProviders).values({ kind: 'openai', name: 'P', baseUrl: url, allowPrivateNetwork: true, ...extra }).returning();
  await t.db.update(aiProviders).set({ apiKey: box.seal('secret', providerContext(p!.id)) }).where(eq(aiProviders.id, p!.id));
  return t.db.insert(aiModels).values(models.map((model) => ({ providerId: p!.id, model, kind: 'chat' as const, inputPrice: 2, outputPrice: 10 }))).returning();
}
const V = z.object({ v: z.number() });
const prompt = { system: 's', messages: [{ role: 'user' as const, content: 'x' }], maxTokens: 10 };
const json = () => router.json({ orgId, purpose: 'deep' }, prompt, V);

it('says so when nothing is configured', async () => {
  await expect(json()).rejects.toBeInstanceOf(NoModelError);
});

it('falls back in the configured order and records every attempt', async () => {
  const [a, b] = await provider(['a', 'b']);
  await t.db.insert(modelRoutes).values({ purpose: 'deep', modelIds: [b!.id, a!.id] });
  replies.b = [401];
  expect(await json()).toEqual({ data: { v: 1 }, model: 'a' });
  expect(asked).toEqual(['b', 'a']);
  const calls = await t.db.select().from(aiCalls).orderBy(aiCalls.createdAt);
  expect(calls.map((c) => [c.model, c.ok, c.inputTokens])).toEqual([['b', false, null], ['a', true, 1000]]);
  expect(calls[1]!.estimatedCost).toBeCloseTo(0.003);
});

it('repeats a temporary failure on the same model first', async () => {
  await provider(['a']);
  replies.a = [503];
  expect((await json()).data).toEqual({ v: 1 });
  expect(asked).toEqual(['a', 'a']);
});

it('asks again for malformed output, then gives up', async () => {
  await provider(['a']);
  replies.a = ['not json', '```json\n{"v":2}\n```'];
  expect((await json()).data).toEqual({ v: 2 });
  expect((await t.db.select().from(aiCalls))[0]!.inputTokens).toBe(2000);
  replies.a = ['{"v":"x"}', '{}'];
  await expect(json()).rejects.toThrow(/wrong format/);
});

it('does not lend the models of the server unless the administrator shares them', async () => {
  await provider(['platform']);
  shared = false;
  await expect(json()).rejects.toBeInstanceOf(NoModelError);
  expect(asked).toEqual([]);
  const [own] = await provider(['own'], { orgId, allowPrivateNetwork: false });
  expect((await router.route(orgId, 'deep')).targets.map((x) => x.model.id)).toEqual([own!.id]);
});

it('never sends an organization with its own models to the platform', async () => {
  await provider(['platform']);
  await provider(['own'], { orgId, allowPrivateNetwork: false });
  await expect(json()).rejects.toThrow(/private or reserved/);
  expect(asked).toEqual([]);
});

it('does not send code to the platform for embeddings when an organization has only its own chat model', async () => {
  const [chat] = await provider(['platform-chat']);
  await t.db.insert(aiModels).values({ providerId: chat!.providerId, model: 'platform-embedding', kind: 'embedding' });
  expect((await router.route(orgId, 'embedding')).targets[0]!.model.model).toBe('platform-embedding');
  await provider(['own'], { orgId, allowPrivateNetwork: false });
  await expect(router.route(orgId, 'embedding')).rejects.toBeInstanceOf(NoModelError);
});

it('does not fall back once text has been shown', async () => {
  await provider(['a', 'b']);
  replies.a = ['partial'];
  await expect(router.text({ orgId, purpose: 'chat' }, prompt, () => { throw new Error('client went away'); })).rejects.toThrow('client went away');
  expect(asked).toEqual(['a']);
});

it('holds a provider to its concurrency limit', async () => {
  await provider(['a'], { maxConcurrency: 2 });
  delay = 60;
  await Promise.all(Array.from({ length: 6 }, json));
  expect(peak).toBe(2);
});
