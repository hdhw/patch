import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import {
  EFFORT, findSecrets, isPublicAddress, loadEnv, mergeSettings, pathFilter, randomToken, redact, RepoSettings, safeFetch, SecretBox,
  UpdateModel, UpdateProvider, UpdateRepo,
} from '../src/index.ts';

describe('SecretBox', () => {
  const box = new SecretBox(Buffer.alloc(32, 7).toString('base64'));
  it('round-trips, and never produces the same ciphertext twice', () => {
    const a = box.seal('sk-secret', 'provider:1');
    expect(box.open(a, 'provider:1')).toBe('sk-secret');
    expect(box.seal('sk-secret', 'provider:1')).not.toBe(a);
  });
  it('rejects tampering, another context and another key', () => {
    const a = box.seal('x', 'provider:1');
    expect(() => box.open(a, 'provider:2')).toThrow();
    expect(() => box.open(a.slice(0, -2) + 'AA', 'provider:1')).toThrow();
    expect(() => new SecretBox(Buffer.alloc(32, 8).toString('base64')).open(a, 'provider:1')).toThrow();
    expect(() => new SecretBox('c2hvcnQ=')).toThrow(/32 bytes/);
  });
});

describe('redaction', () => {
  const gh = `ghp_${'a1B2'.repeat(9)}`;
  it('removes credentials and keeps line numbers', () => {
    const src = `a\n-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----\nconst t = "${gh}";\nlast`;
    const out = redact(src);
    expect(out).not.toContain(gh);
    expect(out).not.toContain('MIIabc');
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
    expect(findSecrets(src)).toEqual([{ kind: 'Private key', line: 2 }, { kind: 'GitHub token', line: 5 }]);
  });
  it('redacts a password in a URL but not a template placeholder', () => {
    expect(redact('postgres://app:hunter22@db/x')).toBe('postgres://app:[REDACTED]@db/x');
    expect(redact('postgres://app:${PASS}@db/x')).toBe('postgres://app:${PASS}@db/x');
  });
  it('leaves ordinary code alone', () => {
    const code = 'const skill = "sk-short"; const url = "https://example.com:8080/a@b";';
    expect(redact(code)).toBe(code);
  });
});

describe('safeFetch', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1',
    '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::',
  ])('treats %s as private', (ip) => expect(isPublicAddress(ip)).toBe(false));
  it.each(['8.8.8.8', '140.82.112.3', '2606:4700::1111'])('treats %s as public', (ip) => expect(isPublicAddress(ip)).toBe(true));

  it('blocks loopback by literal, by name and by odd encodings, unless allowed', async () => {
    const server = createServer((_, res) => res.end('ok')).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    try {
      for (const host of ['127.0.0.1', 'localhost', '2130706433', '0x7f.1', '[::ffff:127.0.0.1]'])
        await expect(safeFetch(`http://${host}:${port}/`), host).rejects.toThrow(/private or reserved/);
      expect(await (await safeFetch(`http://127.0.0.1:${port}/`, { allowPrivateNetwork: true })).text()).toBe('ok');
    } finally {
      server.close();
    }
  });
  it('does not follow redirects or accept other protocols', async () => {
    const server = createServer((_, res) => res.writeHead(302, { location: 'http://169.254.169.254/' }).end()).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    await expect(safeFetch(`http://127.0.0.1:${port}/`, { allowPrivateNetwork: true })).rejects.toThrow();
    await expect(safeFetch('file:///etc/passwd')).rejects.toThrow(/Only http/);
    server.close();
  });
});

describe('.patch.yml', () => {
  const base = RepoSettings.parse({ excludedPaths: ['docs/**'] });
  it('overrides dashboard settings and adds exclusions', () => {
    const { settings, error } = mergeSettings(base, 'review:\n  effort: deep\n  min_severity: high\nexclude: ["gen/**"]\ninstructions: Use the repository layer.');
    expect(error).toBeNull();
    expect(settings).toMatchObject({ effort: 'deep', minSeverity: 'high', excludedPaths: ['docs/**', 'gen/**'], autoReview: true });
  });
  it.each(['review: [', 'review:\n  effort: turbo', 'revue: {}', 'a: &a [1]\nb: *a'])('ignores an invalid file and says why: %j', (src) => {
    const { settings, error } = mergeSettings(base, src);
    expect(error).toMatch(/^\.patch\.yml/);
    expect(settings.effort).toBe('standard');
  });
  it('accepts an empty or missing file', () => {
    expect(mergeSettings(base, '').error).toBeNull();
    expect(mergeSettings(base, null).error).toBeNull();
  });
  it('filters lockfiles and configured paths', () => {
    const keep = pathFilter(['docs/**']);
    expect(['src/a.ts', 'docs/a.md', 'pnpm-lock.yaml', 'web/dist/x.js', '.github/workflows/ci.yml'].filter(keep)).toEqual(['src/a.ts', '.github/workflows/ci.yml']);
  });
});

it('gives each effort level more work than the one before', () => {
  const levels = Object.values(EFFORT);
  for (let i = 1; i < levels.length; i++) {
    expect(levels[i]!.contextBudget).toBeGreaterThan(levels[i - 1]!.contextBudget);
    expect(levels[i]!.related.maxFiles).toBeGreaterThan(levels[i - 1]!.related.maxFiles);
    expect(levels[i]!.reviewers.length).toBeGreaterThanOrEqual(levels[i - 1]!.reviewers.length);
  }
});

it('refuses development mode in production and lists missing variables', () => {
  expect(() => loadEnv({})).toThrow(/APP_URL[\s\S]*GITHUB_APP_ID/);
  const env = {
    APP_URL: 'https://p.example', DATABASE_URL: 'x', REDIS_URL: 'x', PATCH_ENCRYPTION_KEY: 'x', GITHUB_APP_ID: '1', GITHUB_APP_SLUG: 'p',
    GITHUB_CLIENT_ID: 'x', GITHUB_CLIENT_SECRET: 'x', GITHUB_PRIVATE_KEY: '-----BEGIN X', GITHUB_WEBHOOK_SECRET: randomToken(), STRIPE_SECRET_KEY: '',
  };
  expect(loadEnv(env).STRIPE_SECRET_KEY).toBeUndefined();
  expect(() => loadEnv({ ...env, PATCH_DEV_MODE: 'true', NODE_ENV: 'production' })).toThrow(/PATCH_DEV_MODE/);
});

it('does not invent values for fields a partial update leaves out', () => {
  for (const schema of [UpdateModel, UpdateProvider, UpdateRepo]) expect(schema.parse({})).toEqual({});
  expect(UpdateRepo.parse({ settings: { effort: 'deep' } })).toEqual({ settings: { effort: 'deep' } });
});
