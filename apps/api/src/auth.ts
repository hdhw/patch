import { createHash } from 'node:crypto';
import { randomToken, safeEqual } from '@patch/core';
import { and, eq, memberships, organizations, sql, users } from '@patch/db';
import { sealToken, syncAccess } from '@patch/engine';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Http } from './http.ts';

const Flow = z.object({ state: z.string(), verifier: z.string(), returnTo: z.string() });
/** Only paths on this site, so the sign-in link cannot be used to send someone elsewhere. */
export const safePath = (p: unknown) => (typeof p === 'string' && /^\/(?![/\\])[\w\-./?=&%~+:@,]*$/.test(p) ? p : '/app');

export function authRoutes(app: FastifyInstance, h: Http) {
  const { s } = h;
  const redirectUri = `${s.env.APP_URL}/api/auth/github/callback`;
  const flowCookie = `${h.cookie}_flow`;
  const begin = (reply: FastifyReply, returnTo: string) => {
    const flow = { state: randomToken(), verifier: randomToken(48), returnTo };
    reply.setCookie(flowCookie, s.box.seal(JSON.stringify(flow), 'flow'), h.cookieOptions(900));
    return flow;
  };
  const finish = (req: FastifyRequest, reply: FastifyReply) => {
    const sealed = req.cookies[flowCookie];
    reply.clearCookie(flowCookie, h.cookieOptions(0));
    try {
      const flow = Flow.parse(JSON.parse(s.box.open(sealed!, 'flow')));
      return safeEqual(flow.state, String((req.query as { state?: string }).state)) ? flow : null;
    } catch {
      return null;
    }
  };
  const authLimit = async (req: FastifyRequest) => h.limit(`auth:${req.ip}`, (await s.settings()).rateLimits.authPerMinute, 60);

  app.get('/api/auth/github', async (req, reply) => {
    await authLimit(req);
    const flow = begin(reply, safePath((req.query as { returnTo?: string }).returnTo));
    return reply.redirect(s.github.authorizeUrl({ state: flow.state, challenge: createHash('sha256').update(flow.verifier).digest('base64url'), redirectUri }));
  });

  app.get('/api/auth/github/callback', async (req, reply) => {
    await authLimit(req);
    const fail = (code: string) => reply.redirect(`/signin?error=${code}`);
    const flow = finish(req, reply);
    const { code } = req.query as { code?: string };
    if (!flow) return fail('expired');
    if (!code) return fail('denied');
    let token, gh;
    try {
      token = await s.github.exchangeCode(code, flow.verifier, redirectUri);
      gh = await s.github.getUser(token.accessToken);
    } catch (e) {
      s.log.warn({ err: String(e) }, 'sign-in failed');
      return fail('github');
    }
    const [known] = await s.db.select().from(users).where(eq(users.githubId, gh.id));
    if (known?.suspended) return fail('suspended');
    if (!known && !(await s.settings()).flags.signups && !s.env.PATCH_ADMIN_GITHUB_IDS.includes(gh.id)) return fail('signups_closed');
    const values = { login: gh.login, name: gh.name, avatarUrl: gh.avatar_url, lastSeenAt: new Date(), ...(s.env.PATCH_ADMIN_GITHUB_IDS.includes(gh.id) ? { isAdmin: true } : {}) };
    const [saved] = await s.db.insert(users).values({ githubId: gh.id, ...values }).onConflictDoUpdate({ target: users.githubId, set: values }).returning();
    const [user] = await s.db.update(users).set({ githubToken: sealToken(s, saved!.id, token) }).where(eq(users.id, saved!.id)).returning();
    // Access is confirmed before the session exists, so nothing is ever shown from an older grant.
    if (!(await syncAccess(s, user!))) return fail('github');
    await h.startSession(req, reply, user!.id);
    await h.audit(req, user!, { action: 'user.signed_in' });
    return reply.redirect(flow.returnTo);
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await h.endSession(req, reply);
    return { ok: true };
  });

  app.get('/api/me', async (req) => {
    const user = await h.user(req);
    const orgs = await s.db.select({
      login: organizations.login, type: organizations.type, avatarUrl: organizations.avatarUrl, plan: organizations.plan, role: memberships.role,
      connected: sql<boolean>`${organizations.installationId} is not null and not ${organizations.githubSuspended}`, suspended: organizations.suspended,
    }).from(memberships).innerJoin(organizations, eq(memberships.orgId, organizations.id)).where(and(eq(memberships.userId, user.id), eq(memberships.removed, false))).orderBy(organizations.login);
    return { user: { id: user.id, login: user.login, name: user.name, avatarUrl: user.avatarUrl, isAdmin: user.isAdmin }, orgs };
  });
  /** "I changed something on GitHub, look again now." */
  app.post('/api/me/sync', async (req) => {
    const user = await h.user(req);
    await h.limit(`sync:${user.id}`, 6, 60);
    return { ok: await syncAccess(s, user) };
  });

  app.get('/api/install', async (req, reply) => {
    await h.user(req);
    return reply.redirect(s.github.installUrl(begin(reply, '/app').state));
  });
  app.get('/api/install/callback', async (req, reply) => {
    const user = await h.user(req).catch(() => null);
    if (!user) return reply.redirect('/signin');
    const q = req.query as { installation_id?: string; setup_action?: string };
    finish(req, reply);
    if (q.setup_action === 'request') return reply.redirect('/app?requested=1');
    // The installation ID in the URL can be forged. It only picks the page to open; access comes from GitHub.
    await syncAccess(s, user);
    const [org] = await s.db.select({ login: organizations.login }).from(organizations).innerJoin(memberships, and(eq(memberships.orgId, organizations.id), eq(memberships.userId, user.id), eq(memberships.removed, false)))
      .where(eq(organizations.installationId, Number(q.installation_id) || 0));
    return reply.redirect(org ? `/app/${org.login}/repositories?installed=1` : '/app');
  });
}
