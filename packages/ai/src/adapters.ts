import Anthropic, { APIConnectionError, APIError, APIUserAbortError } from '@anthropic-ai/sdk';
import { type ProviderKind, redact, safeFetch } from '@patch/core';
import { call, lines, sse } from './http.ts';
import { type Adapter, AiError, type ChatRequest, type ProviderConfig, type StreamPart, type Usage } from './types.ts';

const withContext = (r: ChatRequest) =>
  r.context ? r.messages.map((m, i) => (i === 0 ? { ...m, content: `${r.context}\n\n${m.content}` } : m)) : r.messages;

/** A stream that ends without its final event was cut off; its text must not pass for a complete answer. */
const cutOff = () => new AiError('The model provider closed the stream early', { retryable: true });

function openai(cfg: ProviderConfig, kind: 'openai' | 'custom'): Adapter {
  const headers: Record<string, string> = cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {};
  return {
    async *stream(r): AsyncIterable<StreamPart> {
      const body = {
        model: r.model,
        messages: [{ role: 'system', content: r.system }, ...withContext(r)],
        [kind === 'openai' ? 'max_completion_tokens' : 'max_tokens']: r.maxTokens,
        stream: true,
        stream_options: { include_usage: true },
      };
      const format = r.schema && { response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema: r.schema } } };
      const res = await call(cfg, '/chat/completions', { headers, body: { ...body, ...format }, signal: r.signal }).catch((e: unknown) => {
        // Many self-hosted servers lack schema support. The prompt also describes the format, so go on without it.
        if (format && kind === 'custom' && e instanceof AiError && (e.status === 400 || e.status === 422)) return call(cfg, '/chat/completions', { headers, body, signal: r.signal });
        throw e;
      });
      const usage: Usage = { input: null, cached: null, output: null };
      let finish: string | null = null, refused = false;
      type Chunk = {
        choices?: { delta?: { content?: string | null; refusal?: string | null }; finish_reason?: string | null }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | null;
        error?: { message?: string };
      };
      for await (const c of sse<Chunk>(res.body!)) {
        if (c.error) throw new AiError(`Model provider error: ${redact(c.error.message ?? 'unknown').slice(0, 300)}`, { retryable: true });
        if (c.usage) Object.assign(usage, { input: c.usage.prompt_tokens ?? null, output: c.usage.completion_tokens ?? null, cached: c.usage.prompt_tokens_details?.cached_tokens ?? null });
        const choice = c.choices?.[0];
        if (choice?.delta?.refusal) refused = true;
        if (choice?.delta?.content) yield { type: 'text', text: choice.delta.content };
        if (choice?.finish_reason) finish = choice.finish_reason;
      }
      if (!finish) throw cutOff();
      yield { type: 'end', usage, stop: refused || finish === 'content_filter' ? 'refusal' : finish === 'length' ? 'length' : 'end' };
    },
    async embed(model, input, signal) {
      const j = (await (await call(cfg, '/embeddings', { headers, body: { model, input }, signal })).json()) as { data: { index: number; embedding: number[] }[]; usage?: { prompt_tokens?: number } };
      return { vectors: j.data.sort((a, b) => a.index - b.index).map((d) => d.embedding), tokens: j.usage?.prompt_tokens ?? null };
    },
    async models() {
      const j = (await (await call(cfg, '/models', { headers, signal: AbortSignal.timeout(15_000) })).json()) as { data?: { id: string }[] };
      return (j.data ?? []).map((m) => m.id);
    },
  };
}

function anthropic(cfg: ProviderConfig): Adapter {
  // Without a key the SDK would pick up credentials from this server's environment and send them to cfg.baseUrl.
  if (!cfg.apiKey) throw new AiError('This Anthropic provider has no API key');
  const client = new Anthropic({
    apiKey: cfg.apiKey, authToken: null, baseURL: cfg.baseUrl,
    // The router owns retries and fallback.
    maxRetries: 0,
    fetch: ((url: string, init: RequestInit) => safeFetch(String(url), {
      method: init.method, headers: Object.fromEntries(new Headers(init.headers)), body: init.body as string, signal: init.signal ?? undefined, allowPrivateNetwork: cfg.allowPrivateNetwork,
    })) as never,
  });
  const convert = (e: unknown) => {
    if (e instanceof APIUserAbortError) return e;
    if (e instanceof APIConnectionError) return new AiError(`Could not reach the model provider: ${redact((e.cause as Error | undefined)?.message ?? e.message)}`, { retryable: true });
    if (e instanceof APIError) return new AiError(`Model provider returned ${e.status ?? 'an error'}: ${redact(e.message).slice(0, 300)}`, { status: e.status ?? null, retryable: !e.status || e.status === 429 || e.status === 408 || e.status >= 500 });
    return e;
  };
  return {
    async *stream(r): AsyncIterable<StreamPart> {
      const [first, ...rest] = r.messages;
      const stream = client.messages.stream({
        model: r.model,
        max_tokens: r.maxTokens,
        system: r.system,
        messages: r.context && first
          ? [{ role: first.role, content: [{ type: 'text', text: r.context, cache_control: { type: 'ephemeral' } }, { type: 'text', text: first.content }] }, ...rest]
          : r.messages,
        ...(r.schema ? { output_config: { format: { type: 'json_schema', schema: r.schema } } } : {}),
      }, { signal: r.signal });
      try {
        for await (const e of stream) if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') yield { type: 'text', text: e.delta.text };
        const m = await stream.finalMessage();
        if (m.stop_reason === 'schema_enforcement_failed') throw new AiError('The model did not produce valid structured output', { retryable: true });
        if (!m.stop_reason) throw cutOff();
        const cached = m.usage.cache_read_input_tokens ?? 0;
        yield {
          type: 'end',
          // input_tokens excludes everything that went through the cache.
          usage: { input: m.usage.input_tokens + cached + (m.usage.cache_creation_input_tokens ?? 0), cached, output: m.usage.output_tokens },
          stop: m.stop_reason === 'refusal' ? 'refusal' : m.stop_reason === 'max_tokens' || m.stop_reason === 'model_context_window_exceeded' ? 'length' : 'end',
        };
      } catch (e) {
        throw convert(e);
      }
    },
    embed: () => Promise.reject(new AiError('Anthropic does not offer an embedding model')),
    async models() {
      try {
        const ids: string[] = [];
        for await (const m of client.models.list({ limit: 100 }, { timeout: 15_000 })) ids.push(m.id);
        return ids;
      } catch (e) {
        throw convert(e);
      }
    },
  };
}

function gemini(cfg: ProviderConfig): Adapter {
  const headers: Record<string, string> = cfg.apiKey ? { 'x-goog-api-key': cfg.apiKey } : {};
  const path = (model: string) => `/v1beta/models/${encodeURIComponent(model.replace(/^models\//, ''))}`;
  return {
    async *stream(r): AsyncIterable<StreamPart> {
      const res = await call(cfg, `${path(r.model)}:streamGenerateContent?alt=sse`, {
        headers, signal: r.signal,
        body: {
          systemInstruction: { parts: [{ text: r.system }] },
          contents: withContext(r).map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
          generationConfig: { maxOutputTokens: r.maxTokens, ...(r.schema ? { responseMimeType: 'application/json', responseJsonSchema: r.schema } : {}) },
        },
      });
      const usage: Usage = { input: null, cached: null, output: null };
      let finish: string | null = null;
      type Chunk = {
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
        promptFeedback?: { blockReason?: string };
        usageMetadata?: { promptTokenCount?: number; cachedContentTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
      };
      for await (const c of sse<Chunk>(res.body!)) {
        if (c.promptFeedback?.blockReason) finish = 'SAFETY';
        const u = c.usageMetadata;
        if (u) Object.assign(usage, { input: u.promptTokenCount ?? null, cached: u.cachedContentTokenCount ?? null, output: u.candidatesTokenCount === undefined ? null : u.candidatesTokenCount + (u.thoughtsTokenCount ?? 0) });
        for (const p of c.candidates?.[0]?.content?.parts ?? []) if (p.text && !p.thought) yield { type: 'text', text: p.text };
        finish = c.candidates?.[0]?.finishReason ?? finish;
      }
      if (!finish) throw cutOff();
      yield { type: 'end', usage, stop: finish === 'STOP' ? 'end' : finish === 'MAX_TOKENS' ? 'length' : 'refusal' };
    },
    async embed(model, inputs, signal) {
      const name = `models/${model.replace(/^models\//, '')}`;
      const res = await call(cfg, `${path(model)}:batchEmbedContents`, { headers, signal, body: { requests: inputs.map((text) => ({ model: name, content: { parts: [{ text }] } })) } });
      return { vectors: ((await res.json()) as { embeddings: { values: number[] }[] }).embeddings.map((e) => e.values), tokens: null };
    },
    async models() {
      const j = (await (await call(cfg, '/v1beta/models?pageSize=1000', { headers, signal: AbortSignal.timeout(15_000) })).json()) as { models?: { name: string }[] };
      return (j.models ?? []).map((m) => m.name.replace(/^models\//, ''));
    },
  };
}

function ollama(cfg: ProviderConfig): Adapter {
  const headers: Record<string, string> = cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {};
  return {
    async *stream(r): AsyncIterable<StreamPart> {
      const messages = [{ role: 'system', content: r.system }, ...withContext(r)];
      // Ollama silently truncates a prompt that exceeds its default window, so the window is sized to the request.
      const chars = messages.reduce((n, m) => n + m.content.length, 0);
      const res = await call(cfg, '/api/chat', {
        headers, signal: r.signal,
        body: { model: r.model, stream: true, messages, ...(r.schema ? { format: r.schema } : {}), options: { num_predict: r.maxTokens, num_ctx: Math.ceil(chars / 3) + r.maxTokens } },
      });
      for await (const line of lines(res.body!)) {
        if (!line.trim()) continue;
        const c = JSON.parse(line) as { message?: { content?: string }; done?: boolean; done_reason?: string; prompt_eval_count?: number; eval_count?: number; error?: string };
        if (c.error) throw new AiError(`Ollama: ${redact(c.error).slice(0, 300)}`, { retryable: true });
        if (c.message?.content) yield { type: 'text', text: c.message.content };
        if (c.done) return yield { type: 'end', usage: { input: c.prompt_eval_count ?? null, cached: null, output: c.eval_count ?? null }, stop: c.done_reason === 'length' ? 'length' : 'end' };
      }
      throw cutOff();
    },
    async embed(model, input, signal) {
      const j = (await (await call(cfg, '/api/embed', { headers, body: { model, input }, signal })).json()) as { embeddings: number[][]; prompt_eval_count?: number };
      return { vectors: j.embeddings, tokens: j.prompt_eval_count ?? null };
    },
    async models() {
      const j = (await (await call(cfg, '/api/tags', { headers, signal: AbortSignal.timeout(15_000) })).json()) as { models?: { name: string }[] };
      return (j.models ?? []).map((m) => m.name);
    },
  };
}

export const DEFAULT_BASE_URL: Record<ProviderKind, string | null> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
  ollama: null,
  custom: null,
};

export function createAdapter(kind: ProviderKind, cfg: ProviderConfig): Adapter {
  switch (kind) {
    case 'anthropic': return anthropic(cfg);
    case 'gemini': return gemini(cfg);
    case 'ollama': return ollama(cfg);
    default: return openai(cfg, kind);
  }
}
