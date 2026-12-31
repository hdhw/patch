import { AiError, NoModelError } from '@patch/ai';
import { BlockedAddressError, randomToken, type Role, roleAtLeast, safeError, sha256 } from '@patch/core';
import { and, auditLogs, desc, eq, isNotNull, memberships, organizations, repoAccess, repositories, sessions, sql, users } from '@patch/db';
import { FixError, ReviewRefused, type Services, syncAccess } from '@patch/engine';
import { GitHubError, RateLimitError } from '@patch/github';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

export type User = typeof users.$inferSelect;
export type Org = typeof organizations.$inferSelect;
export type Repo = typeof repositories.$inferSelect;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
/** Turns any error into what the caller may see. Unknown errors keep their details in the log. */
export function describe(e: unknown): { status: number; code: string; message: string } {
  if (e instanceof ApiError) return { status: e.status, code: e.code, message: e.message };
  if (e instanceof z.ZodError) {
    const i = e.issues[0]!;
    return { status: 400, code: 'invalid', message: `${i.path.length ? `${i.path.join('.')}: ` : ''}${i.message}` };
  }
  if (e instanceof ReviewRefused) return { status: 409, code: 'refused', message: e.message };
  if (e instanceof FixError) return { status: 422, code: 'fix', message: e.message };
  if (e instanceof NoModelError) return { status: 409, code: 'no_model', message: e.message };
  if (e instanceof AiError || e instanceof BlockedAddressError) return { status: 502, code: 'provider', message: safeError(e) };
  if (e instanceof RateLimitError) return { status: 503, code: 'github_limit', message: 'GitHub is limiting requests right now. Try again in a few minutes.' };
  if (e instanceof GitHubError) return { status: 502, code: 'github', message: 'GitHub could not complete the request' };
  // Fastify's own errors, such as a body that is too large.
  const status = (e as { statusCode?: number } | null)?.statusCode;
  if (status && status >= 400 && status < 500) return { status, code: 'invalid', message: (e as Error).message };
  return { status: 500, code: 'internal', message: 'Something went wrong on our side' };
}
// The same answer whether something is missing or belongs to someone else.
export const notFound = () => new ApiError(404, 'not_found', 'Not found');

const uuid = z.uuid();
export const idParam = (req: FastifyRequest, name = 'id') => {
  const r = uuid.safeParse((req.params as Record<string, string>)[name]);
  if (!r.success) throw notFound();
  return r.data;
};
export const param = (req: FastifyRequest, name: string) => (req.params as Record<string, string>)[name]!;
export const PAGE = 30;
export const Page = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1) });
/** Call with one row more than a page holds. */
export const paged = <T>(rows: T[]) => ({ items: rows.slice(0, PAGE), hasMore: rows.length > PAGE });
export const like = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

const SESSION_DAYS = 30, SYNC_EVERY_MS = 10 * 60_000, SYNC_MAX_AGE_MS = 24 * 3600_000;

export class Http {
  readonly s: Services;
  readonly secure: boolean;
  readonly cookie: string;
  constructor(s: Services) {
    this.s = s;
    this.secure = s.env.APP_URL.startsWith('https:');
    this.cookie = this.secure ? '__Host-patch' : 'patch';
  }

  cookieOptions(maxAge: number) {
    return { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: this.secure, maxAge };
  }

  async startSession(req: FastifyRequest, reply: FastifyReply, userId: string) {
    const token = randomToken();
    await this.s.db.insert(sessions).values({ tokenHash: sha256(token), userId, userAgent: req.headers['user-agent']?.slice(0, 300) ?? null, expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000) });
    reply.setCookie(this.cookie, token, this.cookieOptions(SESSION_DAYS * 86_400));
  }
  async endSession(req: FastifyRequest, reply: FastifyReply) {
    const token = req.cookies[this.cookie];
    if (token) await this.s.db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
    reply.clearCookie(this.cookie, this.cookieOptions(0));
  }

  /** The signed-in user. Refreshes what GitHub lets them see at most every ten minutes. */
  async user(req: FastifyRequest): Promise<User> {
    const signedOut = () => new ApiError(401, 'signed_out', 'Sign in to continue');
    const token = req.cookies[this.cookie];
    if (!token) throw signedOut();
    const [row] = await this.s.db.select({ user: users }).from(sessions).innerJoin(users, eq(sessions.userId, users.id)).where(and(eq(sessions.tokenHash, sha256(token)), sql`${sessions.expiresAt} > now()`));
    if (!row || row.user.suspended) throw signedOut();
    const { user } = row, now = Date.now();
    await this.limit(`api:${user.id}`, (await this.s.settings()).rateLimits.apiPerMinute, 60);
    if (now - user.lastSeenAt.getTime() > 5 * 60_000) await this.s.db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, user.id));
    const age = now - (user.accessSyncedAt?.getTime() ?? 0);
    // One request does the sync; the others carry on with what is stored.
    if (age > SYNC_EVERY_MS && (await this.s.redis.set(`patch:sync:${user.id}`, '1', 'EX', 30, 'NX'))) {
      const ok = await syncAccess(this.s, user).catch((e: unknown) => {
        this.s.log.warn({ err: String(e), userId: user.id }, 'access sync failed');
        return null;
      });
      if (ok === false) {
        await this.s.db.delete(sessions).where(eq(sessions.userId, user.id));
        throw new ApiError(401, 'signed_out', 'GitHub no longer recognizes your sign-in. Sign in again.');
      }
    }
    if (age > SYNC_MAX_AGE_MS && !(await this.s.db.select({ at: users.accessSyncedAt }).from(users).where(eq(users.id, user.id))).some((u) => u.at && now - u.at.getTime() < SYNC_MAX_AGE_MS))
      throw new ApiError(503, 'github_unreachable', 'GitHub cannot be reached to confirm your access. Try again shortly.');
    return user;
  }

  async admin(req: FastifyRequest) {
    const user = await this.user(req);
    if (!user.isAdmin) throw notFound();
    return user;
  }

  #check(org: Org, role: Role, need: Role) {
    if (org.suspended) throw new ApiError(403, 'org_suspended', 'This organization is suspended. Contact the administrator of this Patch server.');
    if (!roleAtLeast(role, need)) throw new ApiError(403, 'forbidden', `This needs the ${need} role`);
  }

  async org(req: FastifyRequest, need: Role = 'member') {
    const user = await this.user(req);
    const [row] = await this.s.db.select({ org: organizations, role: memberships.role }).from(organizations)
      .innerJoin(memberships, and(eq(memberships.orgId, organizations.id), eq(memberships.userId, user.id), eq(memberships.removed, false)))
      .where(sql`lower(${organizations.login}) = lower(${param(req, 'org')})`).orderBy(desc(isNotNull(organizations.installationId))).limit(1);
    if (!row) throw notFound();
    this.#check(row.org, row.role, need);
    return { user, ...row };
  }

  /** Both Patch membership and GitHub access to the repository are required. */
  async repo(req: FastifyRequest, repoId: string, need: Role = 'member') {
    const user = await this.user(req);
    const [row] = await this.s.db.select({ repo: repositories, org: organizations, role: memberships.role }).from(repositories)
      .innerJoin(organizations, eq(repositories.orgId, organizations.id))
      .innerJoin(memberships, and(eq(memberships.orgId, organizations.id), eq(memberships.userId, user.id), eq(memberships.removed, false)))
      .innerJoin(repoAccess, and(eq(repoAccess.repoId, repositories.id), eq(repoAccess.userId, user.id))).where(eq(repositories.id, repoId));
    if (!row) throw notFound();
    this.#check(row.org, row.role, need);
    return { user, ...row };
  }
  /** Restricts a list to repositories this user can read on GitHub. */
  visible(userId: string) {
    return sql`${repositories.id} in (select repo_id from repo_access where user_id = ${userId})`;
  }
  installation(org: Org) {
    if (!org.installationId || org.githubSuspended) throw new ApiError(409, 'not_connected', 'The Patch GitHub App is not installed for this organization');
    return org.installationId;
  }

  /** Fixed window. shortcut: allows a double burst across a window edge, use a sliding window if that matters. */
  async limit(key: string, max: number, seconds: number) {
    const window = Math.floor(Date.now() / 1000 / seconds), k = `patch:rl:${key}:${window}`;
    const [[, n]] = (await this.s.redis.multi().incr(k).expire(k, seconds).exec()) as [[null, number]];
    if (n > max) throw Object.assign(new ApiError(429, 'rate_limited', 'Too many requests. Wait a moment and try again.'), { retryAfter: (window + 1) * seconds - Math.floor(Date.now() / 1000) });
  }

  async audit(req: FastifyRequest, user: User, e: { orgId?: string | null; action: string; target?: string; detail?: Record<string, unknown> }) {
    await this.s.db.insert(auditLogs).values({ orgId: e.orgId ?? null, userId: user.id, actor: user.login, action: e.action, target: e.target ?? null, detail: e.detail ?? null, ip: req.ip });
  }
}
