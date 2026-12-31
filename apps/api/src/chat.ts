import { type ChatEvent, CreateConversation, safeError, SendMessage } from '@patch/core';
import { and, asc, conversations, desc, eq, fixes, messages } from '@patch/db';
import { answer } from '@patch/engine';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError, describe, type Http, idParam, notFound } from './http.ts';

export function chatRoutes(app: FastifyInstance, h: Http) {
  const { s } = h;
  const own = async (req: FastifyRequest) => {
    const [c] = await s.db.select().from(conversations).where(eq(conversations.id, idParam(req)));
    if (!c) throw notFound();
    const access = await h.repo(req, c.repoId);
    if (c.userId !== access.user.id) throw notFound();
    return { c, ...access };
  };

  app.get('/api/repos/:id/conversations', async (req) => {
    const { repo, user } = await h.repo(req, idParam(req));
    return s.db.select({ id: conversations.id, title: conversations.title, updatedAt: conversations.updatedAt }).from(conversations).where(and(eq(conversations.repoId, repo.id), eq(conversations.userId, user.id))).orderBy(desc(conversations.updatedAt)).limit(100);
  });
  app.post('/api/repos/:id/conversations', async (req) => {
    const { repo, user } = await h.repo(req, idParam(req));
    const { title } = CreateConversation.parse(req.body ?? {});
    const [c] = await s.db.insert(conversations).values({ repoId: repo.id, userId: user.id, title: title ?? 'New conversation' }).returning();
    return { id: c!.id, title: c!.title, updatedAt: c!.updatedAt };
  });
  app.get('/api/conversations/:id', async (req) => {
    const { c } = await own(req);
    const [list, edits] = await Promise.all([
      s.db.select().from(messages).where(eq(messages.conversationId, c.id)).orderBy(asc(messages.createdAt)),
      s.db.select().from(fixes).where(eq(fixes.conversationId, c.id)),
    ]);
    return { id: c.id, title: c.title, repoId: c.repoId, messages: list, fixes: edits };
  });
  app.delete('/api/conversations/:id', async (req) => {
    const { c } = await own(req);
    await s.db.delete(conversations).where(eq(conversations.id, c.id));
    return { ok: true };
  });

  app.post('/api/conversations/:id/messages', async (req, reply) => {
    const { c, repo, user } = await own(req);
    const { content } = SendMessage.parse(req.body);
    const { flags, rateLimits } = await s.settings();
    if (!flags.chat) throw new ApiError(503, 'paused', 'Chat is turned off by an administrator');
    if (!repo.enabled) throw new ApiError(409, 'not_connected', 'This repository is disconnected');
    await h.limit(`chat:${user.id}`, rateLimits.chatPerHour, 3600);
    const lock = `patch:chat:${c.id}`;
    if (!(await s.redis.set(lock, '1', 'EX', 600, 'NX'))) throw new ApiError(409, 'busy', 'Wait for the current answer to finish');

    const gone = new AbortController();
    reply.raw.on('close', () => gone.abort());
    reply.hijack();
    // X-Accel-Buffering and no-transform stop proxies from holding the stream back.
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff' });
    const emit = (e: ChatEvent) => void (reply.raw.writable && reply.raw.write(`data: ${JSON.stringify(e)}\n\n`));
    const ping = setInterval(() => reply.raw.writable && reply.raw.write(': keep-alive\n\n'), 15_000);
    try {
      await answer(s, { conversationId: c.id, content, signal: AbortSignal.any([gone.signal, AbortSignal.timeout(5 * 60_000)]), emit });
    } catch (e) {
      if (!gone.signal.aborted) {
        s.log.warn({ err: safeError(e), conversationId: c.id }, 'chat failed');
        emit({ type: 'error', message: describe(e).message });
      }
    } finally {
      clearInterval(ping);
      await s.redis.del(lock);
      reply.raw.end();
    }
  });
}
