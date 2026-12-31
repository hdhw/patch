import { Checkout, hmacHex, type PlanId, PLANS, safeEqual } from '@patch/core';
import { auditLogs, eq, or, organizations } from '@patch/db';
import { monthStart, reviewsThisMonth } from '@patch/engine';
import type { FastifyInstance } from 'fastify';
import { ApiError, type Http } from './http.ts';

interface Subscription { id: string; status: string; customer: string; metadata: { org_id?: string }; items: { data: { price: { id: string } }[] } }
/** Stripe keeps retrying the card while a subscription is past due, so the plan stays until it gives up. */
const LIVE = new Set(['active', 'trialing', 'past_due']);

export function billingRoutes(app: FastifyInstance, hooks: FastifyInstance, h: Http) {
  const { s } = h, { env } = s;
  const prices = { team: env.STRIPE_PRICE_TEAM, scale: env.STRIPE_PRICE_SCALE };
  const configured = !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && prices.team && prices.scale);

  async function stripe<T>(path: string, form?: Record<string, string>): Promise<T> {
    const res = await fetch(`${env.STRIPE_API_URL}/v1${path}`, {
      method: form ? 'POST' : 'GET', headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}` }, ...(form ? { body: new URLSearchParams(form) } : {}), signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json()) as T & { error?: { message?: string } };
    if (!res.ok) {
      s.log.error({ status: res.status, message: body.error?.message }, 'stripe request failed');
      throw new ApiError(502, 'stripe', 'Stripe refused the request. Try again later.');
    }
    return body;
  }
  const needStripe = () => {
    if (!configured) throw new ApiError(409, 'payments_off', 'Payments are not configured on this server');
  };

  app.get('/api/orgs/:org/billing', async (req) => {
    const { org } = await h.org(req);
    return { plan: org.plan, status: org.subscriptionStatus, hasSubscription: !!org.stripeSubscriptionId, configured, used: await reviewsThisMonth(s.db, org.id), limit: PLANS[org.plan].reviewsPerMonth, since: monthStart() };
  });
  app.post('/api/orgs/:org/billing/checkout', async (req) => {
    const { org, user } = await h.org(req, 'owner');
    const { plan } = Checkout.parse(req.body);
    needStripe();
    if (org.stripeSubscriptionId && LIVE.has(org.subscriptionStatus ?? '')) throw new ApiError(409, 'subscribed', 'Change an existing subscription from the billing portal');
    const page = `${env.APP_URL}/app/${org.login}/billing`;
    const session = await stripe<{ url: string }>('/checkout/sessions', {
      mode: 'subscription', 'line_items[0][price]': prices[plan]!, 'line_items[0][quantity]': '1', success_url: `${page}?checkout=done`, cancel_url: page,
      client_reference_id: org.id, 'subscription_data[metadata][org_id]': org.id, ...(org.stripeCustomerId ? { customer: org.stripeCustomerId } : {}),
    });
    await h.audit(req, user, { orgId: org.id, action: 'billing.checkout_started', detail: { plan } });
    return { url: session.url };
  });
  app.post('/api/orgs/:org/billing/portal', async (req) => {
    const { org } = await h.org(req, 'owner');
    needStripe();
    if (!org.stripeCustomerId) throw new ApiError(409, 'no_customer', 'This organization has no subscription yet');
    return { url: (await stripe<{ url: string }>('/billing_portal/sessions', { customer: org.stripeCustomerId, return_url: `${env.APP_URL}/app/${org.login}/billing` })).url };
  });

  hooks.post('/webhooks/stripe', async (req, reply) => {
    if (!configured) return reply.code(404).send();
    const raw = req.body as Buffer;
    const parts = String(req.headers['stripe-signature'] ?? '').split(',').map((p) => p.split('=') as [string, string]);
    const t = parts.find(([k]) => k === 't')?.[1] ?? '';
    const expected = hmacHex(env.STRIPE_WEBHOOK_SECRET!, `${t}.${raw.toString('utf8')}`);
    if (Math.abs(Date.now() / 1000 - Number(t)) > 300 || !parts.some(([k, v]) => k === 'v1' && safeEqual(v, expected))) throw new ApiError(400, 'signature', 'Invalid signature');
    const event = JSON.parse(raw.toString('utf8')) as { type: string; data: { object: { id: string } } };
    if (event.type.startsWith('customer.subscription.')) await applySubscription(event.data.object.id);
    return { received: true };
  });

  /** Events can arrive twice or out of order, so the current state is read from Stripe instead of the event. */
  async function applySubscription(id: string) {
    const sub = await stripe<Subscription>(`/subscriptions/${encodeURIComponent(id)}`);
    const [org] = await s.db.select().from(organizations).where(or(eq(organizations.stripeCustomerId, sub.customer), ...(sub.metadata.org_id ? [eq(organizations.id, sub.metadata.org_id)] : [])));
    if (!org) return s.log.warn({ subscription: sub.id }, 'subscription for an unknown organization');
    const live = LIVE.has(sub.status);
    // The end of an older subscription must not cancel the one that replaced it.
    if (!live && org.stripeSubscriptionId && org.stripeSubscriptionId !== sub.id) return;
    const price = sub.items.data[0]?.price.id;
    const plan: PlanId = !live ? 'free' : price === prices.team ? 'team' : price === prices.scale ? 'scale' : org.plan;
    await s.db.update(organizations).set({ plan, stripeCustomerId: sub.customer, stripeSubscriptionId: live ? sub.id : null, subscriptionStatus: sub.status }).where(eq(organizations.id, org.id));
    if (plan !== org.plan) await s.db.insert(auditLogs).values({ orgId: org.id, actor: 'stripe', action: 'billing.plan_changed', detail: { from: org.plan, to: plan } });
  }
}
