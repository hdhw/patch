import { redact, safeFetch } from '@patch/core';
import { AiError, type ProviderConfig } from './types.ts';

export async function call(cfg: ProviderConfig, path: string, init: { headers?: Record<string, string>; body?: unknown; signal?: AbortSignal } = {}) {
  let res;
  try {
    res = await safeFetch(cfg.baseUrl.replace(/\/$/, '') + path, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: { ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
      allowPrivateNetwork: cfg.allowPrivateNetwork,
    });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new AiError(`Could not reach the model provider: ${(e as Error).message}`, { retryable: true });
  }
  if (res.ok) return res;
  const text = (await res.text().catch(() => '')).slice(0, 2000);
  let detail = text;
  try {
    const j = JSON.parse(text) as { error?: { message?: string } | string };
    detail = (typeof j.error === 'string' ? j.error : j.error?.message) ?? text;
  } catch { /* not JSON */ }
  throw new AiError(`Model provider returned ${res.status}: ${redact(detail).slice(0, 300)}`, { status: res.status, retryable: res.status === 429 || res.status === 408 || res.status >= 500 });
}

export async function* lines(body: AsyncIterable<Uint8Array>): AsyncIterable<string> {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true });
    const parts = buf.split(/\r?\n/);
    buf = parts.pop()!;
    yield* parts;
  }
  if (buf) yield buf;
}

/** Data payloads of a server-sent event stream whose events are single-line JSON. */
export async function* sse<T>(body: AsyncIterable<Uint8Array>): AsyncIterable<T> {
  for await (const line of lines(body)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (data === '[DONE]') return;
    if (data) yield JSON.parse(data) as T;
  }
}
