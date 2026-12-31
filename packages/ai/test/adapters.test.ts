import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ProviderKind } from '@patch/core';
import { afterEach, describe, expect, it } from 'vitest';
import { AiError, type ChatRequest, createAdapter, type StreamPart } from '../src/index.ts';

let server: Server | undefined;
let seen: { url: string; headers: IncomingHttpHeaders; body: Record<string, any> }[] = [];
afterEach(() => { server?.close(); seen = []; });

async function provider(kind: ProviderKind, reply: (n: number) => { status?: number; body: string }) {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    seen.push({ url: req.url!, headers: req.headers, body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {} });
    const r = reply(seen.length);
    res.writeHead(r.status ?? 200, { 'content-type': r.body.startsWith('{') ? 'application/json' : 'text/event-stream' }).end(r.body);
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server!.once('listening', r));
  return createAdapter(kind, { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, apiKey: 'key-1', allowPrivateNetwork: true });
}
const events = (...items: object[]) => items.map((i) => `data: ${JSON.stringify(i)}\n\n`).join('');
const request: ChatRequest = { model: 'm', system: 'sys', context: 'CTX', messages: [{ role: 'user', content: 'hi' }], maxTokens: 50, schema: { type: 'object' } };
async function collect(s: AsyncIterable<StreamPart>) {
  let text = '', end: StreamPart | undefined;
  for await (const p of s) if (p.type === 'text') text += p.text; else end = p;
  return { text, end };
}

describe('openai-compatible', () => {
  it('streams text and reports measured usage', async () => {
    const a = await provider('openai', () => ({ body: events(
      { choices: [{ delta: { content: 'he' } }] }, { choices: [{ delta: { content: 'llo' }, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 9, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 4 } } }) + 'data: [DONE]\n\n' }));
    expect(await collect(a.stream(request))).toEqual({ text: 'hello', end: { type: 'end', stop: 'end', usage: { input: 9, cached: 4, output: 2 } } });
    expect(seen[0]).toMatchObject({ url: '/chat/completions', headers: { authorization: 'Bearer key-1' }, body: { max_completion_tokens: 50, messages: [{ role: 'system' }, { content: 'CTX\n\nhi' }] } });
  });
  it('leaves usage empty when the server does not report it', async () => {
    const a = await provider('custom', () => ({ body: events({ choices: [{ delta: { content: 'x' }, finish_reason: 'stop' }] }) }));
    expect((await collect(a.stream(request))).end).toMatchObject({ usage: { input: null, output: null } });
  });
  it('retries a custom server without the schema when it rejects one', async () => {
    const a = await provider('custom', (n) => (n === 1 ? { status: 400, body: '{"error":"response_format unsupported"}' } : { body: events({ choices: [{ delta: { content: 'x' }, finish_reason: 'stop' }] }) }));
    expect((await collect(a.stream(request))).text).toBe('x');
    expect(seen.map((s) => 'response_format' in s.body)).toEqual([true, false]);
  });
  it('treats a cut-off stream as a failure', async () => {
    const a = await provider('openai', () => ({ body: events({ choices: [{ delta: { content: 'half' } }] }) }));
    await expect(collect(a.stream(request))).rejects.toThrow(/closed the stream early/);
  });
  it.each([[429, true], [503, true], [401, false], [404, false]])('marks status %i retryable: %s', async (status, retryable) => {
    const a = await provider('openai', () => ({ status, body: '{"error":{"message":"nope sk-proj-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}' }));
    const e = (await collect(a.stream(request)).catch((x: unknown) => x)) as AiError;
    expect(e).toBeInstanceOf(AiError);
    expect(e).toMatchObject({ status, retryable });
    expect(e.message).not.toContain('sk-proj');
  });
});

describe('anthropic', () => {
  const reply = (stop: string) => ['message_start', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop'].map((type, i) => `event: ${type}\ndata: ${JSON.stringify([
    { type, message: { id: 'x', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 1 } } },
    { type, index: 0, content_block: { type: 'text', text: '' } }, { type, index: 0, delta: { type: 'text_delta', text: 'ok' } }, { type, index: 0 },
    { type, delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 7 } }, { type },
  ][i])}\n\n`).join('');
  it('counts cached input, marks the shared context and asks for the schema', async () => {
    const a = await provider('anthropic', () => ({ body: reply('end_turn') }));
    expect(await collect(a.stream(request))).toEqual({ text: 'ok', end: { type: 'end', stop: 'end', usage: { input: 115, cached: 100, output: 7 } } });
    expect(seen[0]!.url).toBe('/v1/messages');
    expect(seen[0]!.headers.authorization).toBe('Bearer key-1');
    expect(seen[0]!.body.messages[0].content[0]).toMatchObject({ text: 'CTX', cache_control: { type: 'ephemeral' } });
    expect(seen[0]!.body.output_config.format.type).toBe('json_schema');
    expect(seen[0]!.body).not.toHaveProperty('temperature');
  });
  it.each([['refusal', 'refusal'], ['max_tokens', 'length']])('maps stop reason %s', async (stop, expected) => {
    const a = await provider('anthropic', () => ({ body: reply(stop) }));
    expect((await collect(a.stream(request))).end).toMatchObject({ stop: expected });
  });
  it('reports a rejected key as permanent and an overload as temporary', async () => {
    const a = await provider('anthropic', (n) => ({ status: n === 1 ? 401 : 529, body: '{"type":"error","error":{"type":"x","message":"no"}}' }));
    await expect(collect(a.stream(request))).rejects.toMatchObject({ status: 401, retryable: false });
    await expect(collect(a.stream(request))).rejects.toMatchObject({ status: 529, retryable: true });
  });
  it('never borrows credentials from the server environment', () => {
    expect(() => createAdapter('anthropic', { baseUrl: 'https://proxy.example', apiKey: null, allowPrivateNetwork: false })).toThrow(/no API key/);
  });
  it('refuses to connect to a private address by default', async () => {
    await provider('anthropic', () => ({ body: '' }));
    const a = createAdapter('anthropic', { baseUrl: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, apiKey: 'k', allowPrivateNetwork: false });
    await expect(collect(a.stream(request))).rejects.toThrow(/private or reserved/);
    expect(seen).toHaveLength(0);
  });
});

it('gemini: maps roles, usage and safety blocks', async () => {
  const a = await provider('gemini', (n) => ({ body: n === 1
    ? events({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: 'ok' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 2, thoughtsTokenCount: 3 } })
    : events({ promptFeedback: { blockReason: 'SAFETY' } }) }));
  expect(await collect(a.stream({ ...request, messages: [...request.messages, { role: 'assistant', content: 'a' }] }))).toEqual({ text: 'ok', end: { type: 'end', stop: 'end', usage: { input: 8, cached: null, output: 5 } } });
  expect(seen[0]!.url).toBe('/v1beta/models/m:streamGenerateContent?alt=sse');
  expect(seen[0]!.body.contents[1].role).toBe('model');
  expect((await collect(a.stream(request))).end).toMatchObject({ stop: 'refusal' });
});

it('ollama: sizes the context window to the prompt', async () => {
  const a = await provider('ollama', () => ({ body: '{"message":{"content":"ok"}}\n{"done":true,"done_reason":"stop","prompt_eval_count":3,"eval_count":1}\n' }));
  expect(await collect(a.stream({ ...request, context: 'x'.repeat(30_000) }))).toMatchObject({ text: 'ok', end: { usage: { input: 3, output: 1 } } });
  expect(seen[0]!.body.options.num_ctx).toBeGreaterThan(10_000);
});

it.each([
  ['openai', '{"data":[{"index":1,"embedding":[2]},{"index":0,"embedding":[1]}],"usage":{"prompt_tokens":4}}', 4],
  ['gemini', '{"embeddings":[{"values":[1]},{"values":[2]}]}', null],
  ['ollama', '{"embeddings":[[1],[2]],"prompt_eval_count":4}', 4],
] as const)('%s: embeds in order', async (kind, body, tokens) => {
  const a = await provider(kind, () => ({ body }));
  expect(await a.embed('m', ['a', 'b'])).toEqual({ vectors: [[1], [2]], tokens });
});
