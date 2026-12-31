import { webhookDeliveries } from '@patch/db';
import { HANDLED } from '@patch/engine';
import { verifySignature } from '@patch/github';
import type { FastifyInstance } from 'fastify';
import { ApiError, type Http } from './http.ts';

export function githubWebhook(app: FastifyInstance, h: Http) {
  const { s } = h;
  app.post('/webhooks/github', { bodyLimit: 25 * 1024 * 1024 }, async (req, reply) => {
    const raw = req.body as Buffer;
    if (!Buffer.isBuffer(raw) || !verifySignature(s.env.GITHUB_WEBHOOK_SECRET, raw, req.headers['x-hub-signature-256'] as string | undefined)) throw new ApiError(401, 'signature', 'Invalid signature');
    const event = String(req.headers['x-github-event'] ?? ''), id = String(req.headers['x-github-delivery'] ?? '');
    if (!id || id.length > 100) throw new ApiError(400, 'invalid', 'Missing delivery ID');
    if (!HANDLED.has(event)) return reply.code(202).send({ ignored: true });
    const [row] = await s.db.insert(webhookDeliveries).values({ id, source: 'github', event, payload: JSON.parse(raw.toString('utf8')) as Record<string, unknown> }).onConflictDoNothing().returning({ id: webhookDeliveries.id });
    // The delivery is safely stored. If Redis is down, the maintenance sweep picks it up.
    if (row) await s.enqueueWebhook(id).catch((e: unknown) => s.log.error({ err: String(e), id }, 'could not enqueue delivery'));
    return reply.code(202).send({ accepted: true, duplicate: !row });
  });
}
