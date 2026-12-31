// Creates the GitHub App with every setting filled in, and writes its credentials to .env.
// node tools/create-github-app.ts https://patch.example.com [name]
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const app = new URL(process.argv[2] ?? ''), name = process.argv[3] ?? `Patch ${randomBytes(2).toString('hex')}`, file = process.env.ENV_FILE ?? '.env';
if (app.protocol !== 'https:') throw new Error('The address must start with https://, because GitHub sends webhooks to it');
if (existsSync(file) && /^GITHUB_APP_ID=./m.test(readFileSync(file, 'utf8'))) throw new Error(`${file} already has a GitHub App. Remove GITHUB_APP_ID from it to create another`);

const state = randomBytes(16).toString('hex');
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost'), html = (body: string, status = 200) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="en"><title>Create the GitHub App</title><body style="font:16px system-ui;max-width:34rem;margin:15vh auto;padding:0 1rem">${body}`);
  if (url.pathname === '/') {
    const manifest = {
      name, url: app.origin, hook_attributes: { url: `${app.origin}/webhooks/github`, active: true }, redirect_url: `http://localhost:${(server.address() as AddressInfo).port}/done`,
      callback_urls: [`${app.origin}/api/auth/github/callback`], setup_url: `${app.origin}/api/install/callback`, setup_on_update: true, request_oauth_on_install: false, public: true,
      default_permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' }, default_events: ['pull_request', 'push', 'repository'],
    };
    const escaped = JSON.stringify(manifest).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
    return html(`<h1>Create the GitHub App</h1><p>GitHub shows the name and asks you to confirm. The app belongs to the account you are signed in with.</p><form method="post" action="https://github.com/settings/apps/new?state=${state}"><input type="hidden" name="manifest" value="${escaped}"><button style="font:inherit;padding:.5rem 1rem">Continue to GitHub</button></form>`);
  }
  if (url.pathname !== '/done' || url.searchParams.get('state') !== state) return html('Not found', 404);
  const r = await fetch(`https://api.github.com/app-manifests/${encodeURIComponent(url.searchParams.get('code') ?? '')}/conversions`, { method: 'POST', headers: { accept: 'application/vnd.github+json', 'user-agent': 'patch-setup' } });
  if (!r.ok) return html(`<p>GitHub answered ${r.status}. Start this command again.</p>`, 502);
  const a = (await r.json()) as { id: number; slug: string; client_id: string; client_secret: string; webhook_secret: string; pem: string };
  const values: Record<string, string> = {
    APP_URL: app.origin, GITHUB_APP_ID: String(a.id), GITHUB_APP_SLUG: a.slug, GITHUB_CLIENT_ID: a.client_id, GITHUB_CLIENT_SECRET: a.client_secret,
    GITHUB_PRIVATE_KEY: Buffer.from(a.pem).toString('base64'), GITHUB_WEBHOOK_SECRET: a.webhook_secret,
  };
  // Only empty ones: a changed encryption key would make a running database unreadable.
  const secrets: Record<string, string> = { POSTGRES_PASSWORD: randomBytes(24).toString('hex'), ANALYZER_TOKEN: randomBytes(24).toString('hex'), PATCH_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
  if (!existsSync(file)) copyFileSync('.env.example', file);
  let env = readFileSync(file, 'utf8');
  for (const [k, v] of Object.entries(values)) env = env.replace(new RegExp(`^${k}=.*$`, 'm'), () => `${k}=${v}`);
  for (const [k, v] of Object.entries(secrets)) env = env.replace(new RegExp(`^${k}=$`, 'm'), () => `${k}=${v}`);
  writeFileSync(file, env, { mode: 0o600 });
  html('<h1>Done</h1><p>The credentials are in your .env file. You can close this page.</p>');
  console.log(`Created ${a.slug} and wrote ${file}.`);
  server.close();
  server.closeAllConnections();
});
server.listen(Number(process.env.PORT ?? 4020), '127.0.0.1', () => console.log(`Open http://localhost:${(server.address() as AddressInfo).port} and choose "Continue to GitHub".`));
