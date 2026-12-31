import { createSign } from 'node:crypto';
import { hmacHex, safeEqual } from '@patch/core';
import { GitHubClient, GitHubError } from './client.ts';
import type { GhInstallation, GhRepo, GhUser } from './types.ts';

export interface AppConfig {
  GITHUB_APP_ID: string;
  GITHUB_APP_SLUG: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GITHUB_PRIVATE_KEY: string;
  GITHUB_WEB_URL: string;
  GITHUB_API_URL: string;
}

export interface UserToken { accessToken: string; refreshToken: string | null; expiresAt: number | null }

export function verifySignature(secret: string, body: Buffer, header: string | undefined) {
  return !!header && safeEqual(header, `sha256=${hmacHex(secret, body)}`);
}

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');

export class GitHubApp {
  readonly config: AppConfig;
  readonly #tokens = new Map<number, Promise<{ token: string; expires: number }>>();
  readonly #app: GitHubClient;

  constructor(config: AppConfig) {
    this.config = config;
    this.#app = new GitHubClient(config.GITHUB_API_URL, () => this.#jwt());
  }

  #jwt() {
    const now = Math.floor(Date.now() / 1000);
    // Backdated a minute for clock drift; GitHub's maximum lifetime is ten minutes.
    const head = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: now - 60, exp: now + 540, iss: this.config.GITHUB_APP_ID })}`;
    return `${head}.${createSign('RSA-SHA256').update(head).sign(this.config.GITHUB_PRIVATE_KEY, 'base64url')}`;
  }

  async #installationToken(id: number): Promise<string> {
    const cached = this.#tokens.get(id);
    if (cached) {
      const t = await cached.catch(() => null);
      if (t && t.expires - Date.now() > 5 * 60_000) return t.token;
      // Another caller renewed it while this one was waiting.
      if (this.#tokens.get(id) !== cached && this.#tokens.has(id)) return this.#installationToken(id);
    }
    const fresh = this.#app
      .json<{ token: string; expires_at: string }>(`/app/installations/${id}/access_tokens`, { method: 'POST' })
      .then((r) => ({ token: r.token, expires: Date.parse(r.expires_at) }));
    this.#tokens.set(id, fresh);
    fresh.catch(() => this.#tokens.delete(id));
    return (await fresh).token;
  }

  installation(id: number) {
    return new GitHubClient(this.config.GITHUB_API_URL, () => this.#installationToken(id));
  }
  asUser(token: string) {
    return new GitHubClient(this.config.GITHUB_API_URL, () => token);
  }
  getInstallation(id: number) {
    return this.#app.json<GhInstallation>(`/app/installations/${id}`);
  }
  async uninstall(id: number) {
    this.#tokens.delete(id);
    await this.#app.json(`/app/installations/${id}`, { method: 'DELETE' }).catch((e) => {
      if (!(e instanceof GitHubError && e.status === 404)) throw e;
    });
  }

  installUrl(state: string) {
    return `${this.config.GITHUB_WEB_URL}/apps/${this.config.GITHUB_APP_SLUG}/installations/new?state=${encodeURIComponent(state)}`;
  }
  authorizeUrl(p: { state: string; challenge: string; redirectUri: string }) {
    const q = new URLSearchParams({
      client_id: this.config.GITHUB_CLIENT_ID, redirect_uri: p.redirectUri, state: p.state, code_challenge: p.challenge, code_challenge_method: 'S256',
    });
    return `${this.config.GITHUB_WEB_URL}/login/oauth/authorize?${q}`;
  }

  async #token(params: Record<string, string>): Promise<UserToken> {
    const res = await fetch(`${this.config.GITHUB_WEB_URL}/login/oauth/access_token`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ client_id: this.config.GITHUB_CLIENT_ID, client_secret: this.config.GITHUB_CLIENT_SECRET, ...params }),
      signal: AbortSignal.timeout(15_000),
    });
    const r = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
    // GitHub reports a bad code with status 200.
    if (!res.ok || !r.access_token) throw new GitHubError(401, `GitHub sign-in failed: ${r.error ?? res.status}`);
    return { accessToken: r.access_token, refreshToken: r.refresh_token ?? null, expiresAt: r.expires_in ? Date.now() + r.expires_in * 1000 : null };
  }
  exchangeCode(code: string, verifier: string, redirectUri: string) {
    return this.#token({ code, code_verifier: verifier, redirect_uri: redirectUri });
  }
  refreshUserToken(refreshToken: string) {
    return this.#token({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  getUser(token: string) {
    return this.asUser(token).json<GhUser>('/user');
  }
  /** Asked before writing on someone's behalf: the app may push where this person may not. */
  async canPush(token: string, fullName: string) {
    const r = await this.asUser(token).json<{ permissions?: { push?: boolean } }>(`/repos/${fullName}`);
    return r.permissions?.push === true;
  }
  /** What the user can reach through this app. This is the source of truth for tenant access. */
  async userAccess(token: string): Promise<{ installation: GhInstallation; repos: GhRepo[] }[]> {
    const gh = this.asUser(token);
    const installations = await gh.all<GhInstallation>('/user/installations', { key: 'installations' });
    return Promise.all(installations.map(async (installation) => ({
      installation,
      repos: installation.suspended_at ? [] : await gh.all<GhRepo>(`/user/installations/${installation.id}/repositories`, { key: 'repositories' }),
    })));
  }
}
