import { gte, healthChecks, sql } from '@patch/db';
import { checkHealth, COMPONENTS } from '@patch/engine';
import type { FastifyInstance } from 'fastify';
import type { Http } from './http.ts';
import { dayOf, since } from './orgs.ts';

const DAYS = 90;

export function publicRoutes(app: FastifyInstance, h: Http) {
  const { s } = h;
  app.get('/healthz', () => ({ ok: true }));
  app.get('/readyz', async (_, reply) => {
    const bad = (await checkHealth(s)).filter((c) => !c.ok && (c.component === 'database' || c.component === 'redis'));
    return reply.code(bad.length ? 503 : 200).send({ ok: !bad.length });
  });

  app.get('/api/config', async () => ({
    devMode: s.env.PATCH_DEV_MODE, signups: (await s.settings()).flags.signups,
    payments: !!(s.env.STRIPE_SECRET_KEY && s.env.STRIPE_WEBHOOK_SECRET && s.env.STRIPE_PRICE_TEAM && s.env.STRIPE_PRICE_SCALE),
  }));

  let cached: { at: number; value: Promise<unknown> } | undefined;
  app.get('/api/status', () => {
    // One measurement serves everyone for 20 seconds, so visitors cannot cause load.
    if (!cached || Date.now() - cached.at > 20_000) {
      cached = { at: Date.now(), value: status() };
      cached.value.catch(() => (cached = undefined));
    }
    return cached.value;
  });
  async function status() {
    const [now, days] = await Promise.all([
      checkHealth(s),
      s.db.select({ component: healthChecks.component, day: dayOf(healthChecks.checkedAt), ok: sql<number>`count(*) filter (where ${healthChecks.ok})::int`, total: sql<number>`count(*)::int` }).from(healthChecks).where(gte(healthChecks.checkedAt, since(DAYS))).groupBy(healthChecks.component, sql`2`),
    ]);
    return {
      checkedAt: new Date(),
      components: now.map((c) => ({
        ...c,
        // Null marks a day without measurements. It is shown as unknown, not as up.
        history: Array.from({ length: DAYS }, (_, i) => {
          const day = new Date(since(DAYS).getTime() + i * 86_400_000).toISOString().slice(0, 10), d = days.find((x) => x.component === c.component && x.day === day);
          return { day, uptime: d ? d.ok / d.total : null };
        }),
      })).sort((a, b) => COMPONENTS.indexOf(a.component) - COMPONENTS.indexOf(b.component)),
    };
  }
}
