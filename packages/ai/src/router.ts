import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { type RoutePurpose, safeError, type SecretBox } from '@patch/core';
import { aiCalls, aiModels, aiProviders, and, type Db, eq, isNull, modelRoutes } from '@patch/db';
import type { Redis } from 'ioredis';
import type { z } from 'zod';
import { createAdapter } from './adapters.ts';
import { type Adapter, AiError, type ChatRequest, type Usage } from './types.ts';

type Model = typeof aiModels.$inferSelect;
type Provider = typeof aiProviders.$inferSelect;
export interface Route { targets: { model: Model; provider: Provider }[]; contextBudget: number | null }
export interface CallScope { orgId: string; repoId?: string; reviewId?: string; purpose: RoutePurpose; label?: string }
export type Prompt = Omit<ChatRequest, 'model'>;

const LEASE_MS = 15 * 60_000;
// Sorted set of leases by expiry. A crashed process loses its slot when the lease runs out.
const ACQUIRE = `
redis.call('zremrangebyscore', KEYS[1], '-inf', ARGV[1])
if redis.call('zcard', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('zadd', KEYS[1], ARGV[3], ARGV[4])
redis.call('pexpire', KEYS[1], ARGV[5])
return 1`;

export const providerContext = (id: string) => `ai_provider:${id}`;

export class NoModelError extends Error {
  constructor(kind: 'chat' | 'embedding') {
    super(kind === 'chat' ? 'No AI model is configured. An organization admin needs to add a provider and a model in the settings.' : 'No embedding model is configured.');
  }
}

export class AiRouter {
  readonly #db: Db;
  readonly #redis: Redis;
  readonly #box: SecretBox;
  readonly #shared: () => Promise<boolean>;
  constructor(db: Db, redis: Redis, box: SecretBox, shared: () => Promise<boolean>) {
    this.#db = db;
    this.#redis = redis;
    this.#box = box;
    this.#shared = shared;
  }

  adapter(p: Provider): Adapter {
    return createAdapter(p.kind, { baseUrl: p.baseUrl, apiKey: p.apiKey && this.#box.open(p.apiKey, providerContext(p.id)), allowPrivateNetwork: p.allowPrivateNetwork });
  }

  /** An organization with its own models never falls through to the platform's, even for a kind it lacks, so its code only goes where it chose. One without models gets the platform's only if the administrator shares them. */
  async route(orgId: string, purpose: RoutePurpose): Promise<Route> {
    const kind = purpose === 'embedding' ? 'embedding' : 'chat';
    for (const scope of (await this.#shared()) ? [orgId, null] : [orgId]) {
      const all = await this.#db.select({ model: aiModels, provider: aiProviders }).from(aiModels)
        .innerJoin(aiProviders, eq(aiModels.providerId, aiProviders.id))
        .where(and(scope ? eq(aiProviders.orgId, scope) : isNull(aiProviders.orgId), eq(aiProviders.enabled, true), eq(aiModels.enabled, true)))
        .orderBy(aiProviders.createdAt, aiModels.model);
      if (!all.length) continue;
      const rows = all.filter((r) => r.model.kind === kind);
      if (!rows.length) break;
      const [route] = await this.#db.select().from(modelRoutes).where(and(scope ? eq(modelRoutes.orgId, scope) : isNull(modelRoutes.orgId), eq(modelRoutes.purpose, purpose)));
      const chosen = (route?.modelIds ?? []).flatMap((id) => rows.find((r) => r.model.id === id) ?? []);
      return { targets: chosen.length ? chosen : rows.slice(0, 1), contextBudget: route?.contextBudget ?? null };
    }
    throw new NoModelError(kind);
  }

  async #slot<T>(p: Provider, signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
    const key = `patch:ai:slots:${p.id}`, lease = randomUUID();
    while (!(await this.#redis.eval(ACQUIRE, 1, key, Date.now(), p.maxConcurrency, Date.now() + LEASE_MS, lease, LEASE_MS)))
      await sleep(150 + Math.random() * 200, undefined, { signal });
    try {
      return await fn();
    } finally {
      await this.#redis.zrem(key, lease).catch(() => {});
    }
  }

  async #record(scope: CallScope, t: Route['targets'][number], started: number, usage: Usage | null, error: unknown) {
    const m = t.model;
    const cost = usage?.input != null && usage.output != null && m.inputPrice != null && m.outputPrice != null
      ? ((usage.input - (usage.cached ?? 0)) * m.inputPrice + (usage.cached ?? 0) * (m.cachedPrice ?? m.inputPrice) + usage.output * m.outputPrice) / 1e6
      : null;
    await this.#db.insert(aiCalls).values({
      orgId: scope.orgId, repoId: scope.repoId, reviewId: scope.reviewId, purpose: scope.label ?? scope.purpose, providerName: t.provider.name, model: m.model,
      inputTokens: usage?.input, cachedTokens: usage?.cached, outputTokens: usage?.output, durationMs: Math.round(performance.now() - started),
      estimatedCost: cost, ok: !error, error: error ? safeError(error) : null,
    });
  }

  /** Tries each routed model in turn, repeating a request once when the failure looks temporary. */
  async #withFallback<T>(scope: CallScope, signal: AbortSignal | undefined, run: (a: Adapter, m: Model, report: (u: Usage) => void) => Promise<T>, canRetry = () => true) {
    const { targets } = await this.route(scope.orgId, scope.purpose);
    let last: unknown;
    for (const t of targets) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const started = performance.now();
        let usage: Usage | null = null;
        try {
          const value = await this.#slot(t.provider, signal, () => run(this.adapter(t.provider), t.model, (u) => void (usage = u)));
          await this.#record(scope, t, started, usage, null);
          return { value, model: t.model, provider: t.provider };
        } catch (e) {
          await this.#record(scope, t, started, usage, e);
          if (signal?.aborted || !canRetry()) throw e;
          last = e;
          if (!(e instanceof AiError && e.retryable) || attempt === 2) break;
          await sleep(1500 + Math.random() * 1000, undefined, { signal });
        }
      }
    }
    throw last;
  }

  static #limits(m: Model, p: Prompt): ChatRequest {
    // A small local model cannot give most of its window to output.
    return { ...p, model: m.model, maxTokens: m.contextWindow ? Math.min(p.maxTokens, Math.floor(m.contextWindow / 3)) : p.maxTokens };
  }

  /** Structured output: parsed, validated, and asked for once more if it does not fit the schema. */
  async json<T extends z.ZodType>(scope: CallScope, prompt: Prompt, schema: T) {
    const r = await this.#withFallback(scope, prompt.signal, async (adapter, m, report) => {
      const total: Usage = { input: null, cached: null, output: null };
      const messages = [...prompt.messages];
      for (let attempt = 1; ; attempt++) {
        let text = '', stop = 'end';
        for await (const part of adapter.stream(AiRouter.#limits(m, { ...prompt, messages }))) {
          if (part.type === 'text') text += part.text;
          else {
            for (const k of ['input', 'cached', 'output'] as const) if (part.usage[k] != null) total[k] = (total[k] ?? 0) + part.usage[k];
            report({ ...total });
            stop = part.stop;
          }
        }
        if (stop === 'refusal') throw new AiError('The model declined this request');
        if (stop === 'length') throw new AiError('The model ran out of output tokens before finishing');
        const parsed = parseJson(text, schema);
        if (parsed.ok) return parsed.data;
        if (attempt === 2) throw new AiError(`The model returned output in the wrong format: ${parsed.error}`);
        messages.push({ role: 'assistant', content: text || '(empty)' }, { role: 'user', content: `That did not match the required format: ${parsed.error}\nReturn only the corrected JSON.` });
      }
    });
    return { data: r.value as z.infer<T>, model: r.model.model };
  }

  /** Streams text. Falls back only until the first token, since the reader has seen everything after that. */
  async text(scope: CallScope, prompt: Prompt, onText: (text: string) => void) {
    let started = false;
    const r = await this.#withFallback(scope, prompt.signal, async (adapter, m, report) => {
      let text = '';
      for await (const part of adapter.stream(AiRouter.#limits(m, prompt))) {
        if (part.type === 'text') {
          started = true;
          text += part.text;
          onText(part.text);
        } else {
          report(part.usage);
          if (part.stop === 'refusal') throw new AiError('The model declined this request');
        }
      }
      return text;
    }, () => !started);
    return { text: r.value, model: r.model.model };
  }

  async embed(scope: Omit<CallScope, 'purpose'>, inputs: string[], signal?: AbortSignal) {
    const r = await this.#withFallback({ ...scope, purpose: 'embedding' }, signal, async (adapter, m, report) => {
      const { vectors, tokens } = await adapter.embed(m.model, inputs, signal);
      report({ input: tokens, cached: null, output: tokens === null ? null : 0 });
      if (vectors.length !== inputs.length) throw new AiError('The embedding provider returned the wrong number of vectors');
      return vectors;
    });
    return { vectors: r.value, model: `${r.provider.id}:${r.model.model}` };
  }
}

export function parseJson<T extends z.ZodType>(text: string, schema: T): { ok: true; data: z.infer<T> } | { ok: false; error: string } {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end < start) return { ok: false, error: 'no JSON object found' };
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const r = schema.safeParse(raw);
  return r.success ? { ok: true, data: r.data } : { ok: false, error: r.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
}
