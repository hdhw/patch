import { setTimeout as sleep } from 'node:timers/promises';

export class GitHubError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Carries the time GitHub asked us to come back, so a job can wait without using up an attempt. */
export class RateLimitError extends GitHubError {
  readonly retryAt: Date;
  constructor(retryAt: Date) {
    super(429, `GitHub rate limit reached. Retry after ${retryAt.toISOString()}`);
    this.retryAt = retryAt;
  }
}

function rateLimit(res: Response): Date | null {
  if (res.status !== 403 && res.status !== 429) return null;
  const after = Number(res.headers.get('retry-after'));
  if (after > 0) return new Date(Date.now() + after * 1000);
  if (res.headers.get('x-ratelimit-remaining') === '0') return new Date((Number(res.headers.get('x-ratelimit-reset')) || Date.now() / 1000 + 60) * 1000);
  return res.status === 429 ? new Date(Date.now() + 60_000) : null;
}

export interface RequestOptions { method?: string; body?: unknown; accept?: string }

/** GitHub REST with one credential. `auth` is called per request, so an expiring token is refreshed in time. */
export class GitHubClient {
  readonly #base: string;
  readonly #auth: () => Promise<string> | string;
  constructor(base: string, auth: () => Promise<string> | string) {
    this.#base = base.replace(/\/$/, '');
    this.#auth = auth;
  }

  async raw(path: string, { method = 'GET', body, accept = 'application/vnd.github+json' }: RequestOptions = {}): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      let res: Response | null = null;
      try {
        res = await fetch(path.startsWith('http') ? path : this.#base + path, {
          method,
          headers: {
            accept, authorization: `Bearer ${await this.#auth()}`, 'user-agent': 'patch-review', 'x-github-api-version': '2022-11-28',
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(60_000),
        });
      } catch (e) {
        // A write may have reached GitHub before the connection failed, so only reads are repeated.
        if (method !== 'GET' || attempt === 3) throw e;
      }
      if (res?.ok) return res;
      if (res) {
        const retryAt = rateLimit(res);
        if (retryAt) throw new RateLimitError(retryAt);
        if (res.status < 500 || method !== 'GET' || attempt === 3) {
          const detail = (await res.json().catch(() => null)) as { message?: string; errors?: unknown } | null;
          throw new GitHubError(res.status, `GitHub ${method} ${path.split('?')[0]} failed: ${res.status} ${detail?.message ?? ''}${detail?.errors ? ` ${JSON.stringify(detail.errors).slice(0, 300)}` : ''}`);
        }
        await res.body?.cancel();
      }
      await sleep(300 * 2 ** attempt);
    }
  }

  async json<T>(path: string, options?: RequestOptions): Promise<T> {
    const res = await this.raw(path, options);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  /** Follows pages. `key` names the array for endpoints that wrap their results. */
  async all<T>(path: string, { key, max = 3000 }: { key?: string; max?: number } = {}): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; out.length < max; page++) {
      const data = await this.json<unknown>(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      const items = (key ? (data as Record<string, T[]>)[key]! : data) as T[];
      out.push(...items);
      if (items.length < 100) break;
    }
    return out.slice(0, max);
  }
}
