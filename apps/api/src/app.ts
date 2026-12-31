import cookie from '@fastify/cookie';
import type { Services } from '@patch/engine';
import Fastify, { type FastifyBaseLogger } from 'fastify';
import { adminRoutes } from './admin.ts';
import { aiRoutes } from './ai.ts';
import { authRoutes } from './auth.ts';
import { billingRoutes } from './billing.ts';
import { chatRoutes } from './chat.ts';
import { ApiError, describe, Http } from './http.ts';
import { orgRoutes } from './orgs.ts';
import { publicRoutes } from './public.ts';
import { repoRoutes } from './repos.ts';
import { reviewRoutes } from './reviews.ts';
import { githubWebhook } from './webhooks.ts';

export async function buildApp(s: Services, loggerInstance?: FastifyBaseLogger) {
  // Only proxies on a private network may name the client's address.
  const app = Fastify({ ...(loggerInstance ? { loggerInstance } : {}), trustProxy: 'loopback, linklocal, uniquelocal', bodyLimit: 1024 * 1024, forceCloseConnections: 'idle' });
  const h = new Http(s);
  const origin = new URL(s.env.APP_URL).origin;
  await app.register(cookie);

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff').header('cache-control', 'no-store').header('referrer-policy', 'same-origin');
    // Browsers always send Origin with these methods, so a missing one is not from our pages.
    if (req.url.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin !== origin) throw new ApiError(403, 'origin', 'Cross-site request refused');
  });
  app.setErrorHandler((e, req, reply) => {
    const d = describe(e);
    if (d.status >= 500) s.log.error({ err: e, method: req.method, path: req.url.split('?')[0] }, 'request failed');
    if (e instanceof ApiError && 'retryAfter' in e) reply.header('retry-after', String(e.retryAfter));
    return reply.code(d.status).send({ error: { code: d.code, message: d.message } });
  });
  app.setNotFoundHandler((_, reply) => reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } }));

  publicRoutes(app, h);
  authRoutes(app, h);
  orgRoutes(app, h);
  repoRoutes(app, h);
  reviewRoutes(app, h);
  chatRoutes(app, h);
  aiRoutes(app, h, '/api/orgs/:org', async (req) => {
    const { org, user } = await h.org(req, 'admin');
    return { orgId: org.id, user };
  });
  adminRoutes(app, h);
  await app.register(async (hooks) => {
    // Signatures cover the exact bytes, so these two routes read the body unparsed.
    hooks.removeAllContentTypeParsers();
    hooks.addContentTypeParser('*', { parseAs: 'buffer' }, (_, body, done) => done(null, body));
    githubWebhook(hooks, h);
    billingRoutes(app, hooks, h);
  });
  return app;
}
