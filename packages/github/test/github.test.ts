import { generateKeyPairSync } from 'node:crypto';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { hmacHex } from '@patch/core';
import { afterEach, describe, expect, it } from 'vitest';
import { GitHubApp, GitHubClient, RateLimitError, readTarball, RepoApi, verifySignature } from '../src/index.ts';

let server: Server | undefined;
afterEach(() => void server?.close());
async function serve(fn: RequestListener) {
  server = createServer(fn).listen(0, '127.0.0.1');
  await new Promise((r) => server!.once('listening', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

it('accepts only a correct webhook signature', () => {
  const body = Buffer.from('{"a":1}');
  expect(verifySignature('s', body, `sha256=${hmacHex('s', body)}`)).toBe(true);
  expect(verifySignature('s', Buffer.from('{"a":2}'), `sha256=${hmacHex('s', body)}`)).toBe(false);
  expect(verifySignature('s', body, `sha256=${hmacHex('other', body)}`)).toBe(false);
  expect(verifySignature('s', body, undefined)).toBe(false);
});

describe('client', () => {
  it('retries a failed read but not a failed write', async () => {
    const hits = { GET: 0, POST: 0 };
    const url = await serve((req, res) => {
      const n = ++hits[req.method as 'GET'];
      res.writeHead(req.method === 'GET' && n === 3 ? 200 : 502).end('{"ok":true}');
    });
    const gh = new GitHubClient(url, () => 't');
    expect(await gh.json('/x')).toEqual({ ok: true });
    await expect(gh.json('/x', { method: 'POST', body: {} })).rejects.toThrow(/502/);
    expect(hits).toEqual({ GET: 3, POST: 1 });
  });
  it('reports when a rate limit ends', async () => {
    const reset = Math.floor(Date.now() / 1000) + 900;
    const url = await serve((_, res) => res.writeHead(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }).end('{}'));
    const e = await new GitHubClient(url, () => 't').json('/x').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(RateLimitError);
    expect((e as RateLimitError).retryAt.getTime()).toBe(reset * 1000);
  });
  it('does not mistake a permission error for a rate limit', async () => {
    const url = await serve((_, res) => res.writeHead(403, { 'x-ratelimit-remaining': '4000' }).end('{"message":"Resource not accessible"}'));
    await expect(new GitHubClient(url, () => 't').json('/x')).rejects.toThrow(/not accessible/);
  });
  it('follows pages', async () => {
    const url = await serve((req, res) => {
      const page = Number(new URL(req.url!, 'http://x').searchParams.get('page'));
      res.end(JSON.stringify({ items: Array.from({ length: page === 1 ? 100 : 5 }, (_, i) => i) }));
    });
    expect(await new GitHubClient(url, () => 't').all('/x', { key: 'items' })).toHaveLength(105);
  });
});

it('shares one installation token between parallel requests and renews it before expiry', async () => {
  let issued = 0, life = 3600;
  const url = await serve((req, res) => {
    if (req.url!.endsWith('/access_tokens')) return void res.end(JSON.stringify({ token: `tok${++issued}`, expires_at: new Date(Date.now() + life * 1000).toISOString() }));
    res.end(JSON.stringify({ auth: req.headers.authorization }));
  });
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const app = new GitHubApp({ GITHUB_API_URL: url, GITHUB_WEB_URL: url, GITHUB_APP_ID: '1', GITHUB_APP_SLUG: 'p', GITHUB_CLIENT_ID: 'c', GITHUB_CLIENT_SECRET: 's', GITHUB_PRIVATE_KEY: privateKey });
  life = 60;
  const gh = app.installation(5);
  await gh.json('/a');
  expect(issued).toBe(1);
  life = 3600;
  await Promise.all([gh.json('/b'), gh.json('/c'), gh.json('/d')]);
  expect(issued).toBe(2);
  expect(await gh.json('/e')).toEqual({ auth: 'Bearer tok2' });
});

function tar(entries: [name: string, content: string, type?: string][]) {
  const blocks = entries.flatMap(([name, content, type = '0']) => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 100), 0);
    h.write(Buffer.byteLength(content).toString(8).padStart(11, '0'), 124);
    h.write(type, 156);
    const body = Buffer.alloc(Math.ceil(Buffer.byteLength(content) / 512) * 512);
    body.write(content);
    return [h, body];
  });
  return new Response(gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))).body!;
}

describe('tarball', () => {
  it('reads files, long paths and skips links', async () => {
    const long = `acme-abc/${'deep/'.repeat(30)}file.ts`;
    const record = ` path=${long}\n`;
    const pax = `${record.length + 3}${record}`;
    const files = await readTarball(tar([
      ['pax_global_header', '52 comment=abc\n', 'g'], ['acme-abc/', '', '5'], ['acme-abc/src/a.ts', 'x'.repeat(700)],
      ['acme-abc/link', '', '2'], ['PaxHeader', pax, 'x'], [long, 'long'], ['acme-abc/skip.bin', 'no'],
    ]), (p) => !p.endsWith('.bin'), 1e6);
    expect([...files.keys()]).toEqual(['src/a.ts', long.slice('acme-abc/'.length)]);
    expect(files.get('src/a.ts')!.length).toBe(700);
  });
  it('stops at the size limit', async () => {
    await expect(readTarball(tar([['a/b', 'x'.repeat(200_000)]]), () => true, 100_000)).rejects.toThrow(/larger than/);
  });
});

it('escapes paths and returns null for a missing file', async () => {
  const seen: string[] = [];
  const url = await serve((req, res) => {
    seen.push(req.url!);
    res.writeHead(404).end('{"message":"Not Found"}');
  });
  expect(await new RepoApi(new GitHubClient(url, () => 't'), 'acme/web').file('src/[id]/a b#.ts', 'main')).toBeNull();
  expect(seen).toEqual(['/repos/acme/web/contents/src/%5Bid%5D/a%20b%23.ts?ref=main']);
});
