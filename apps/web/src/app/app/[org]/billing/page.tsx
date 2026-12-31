'use client';
import { PLAN_IDS, type PlanId, PLANS } from '@patch/core/shared';
import { useSearchParams } from 'next/navigation';
import { Meter } from '@/components/chart';
import { useOrg } from '@/components/session';
import { effortLabel } from '@/components/status';
import { Button, Cell, Page, Panel, Section, State, Table } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { int, label } from '@/lib/format';

interface Billing { plan: PlanId; status: string | null; hasSubscription: boolean; configured: boolean; used: number; limit: number; since: string }
export default function BillingPage() {
  const org = useOrg(), { busy, run } = useAction(), returned = useSearchParams().get('checkout') === 'done';
  const state = useApi<Billing>(`${org.api}/billing`, { refreshInterval: (d) => (returned && d?.plan === 'free' ? 2000 : 0) });
  const visit = (name: string, path: string, body: object) => run(name, async () => { location.assign((await api<{ url: string }>(`${org.api}/billing/${path}`, 'POST', body)).url); });
  return (
    <Page title="Billing" description="One plan covers the whole organization.">
      <State {...state} what="billing">{(d) => (
        <>
          {returned && <p role="status" className="mb-5 rounded-md border border-line-strong px-3 py-2.5">{d.plan === 'free' ? 'Payment received. Waiting for Stripe to confirm the plan.' : `You are on the ${PLANS[d.plan].name} plan.`}</p>}
          <Panel className="grid gap-6 p-5 sm:grid-cols-2">
            <div><p className="text-muted">Current plan</p><p className="mt-0.5 text-lg font-semibold">{PLANS[d.plan].name}{PLANS[d.plan].price > 0 && <span className="ml-2 text-ui font-normal text-muted">${PLANS[d.plan].price} per month</span>}</p>{d.status && <p className="mt-0.5 text-muted">Subscription: {label(d.status)}</p>}
              {d.status === 'past_due' && <p role="alert" className="mt-1 text-critical">The last payment failed. Update the card to keep the plan.</p>}
              {d.hasSubscription && d.configured && org.can('owner') && <Button className="mt-3" busy={busy === 'portal'} onClick={() => void visit('portal', 'portal', {})}>Manage subscription and invoices</Button>}</div>
            <Meter label="Reviews this month" used={d.used} limit={d.limit} />
          </Panel>
          <Section title="Plans">
            <Table head={['Plan', 'Price', { label: 'Reviews per month', right: true }, 'Effort levels', { label: 'Data kept', right: true }, { label: 'Actions', hide: true }]}>
              {PLAN_IDS.map((id) => { const p = PLANS[id]; return <tr key={id}><Cell className="font-medium">{p.name}</Cell><Cell>{p.price ? `$${p.price} per month` : 'Free'}</Cell><Cell right>{int(p.reviewsPerMonth)}</Cell><Cell>{p.efforts.map(effortLabel).join(', ')}</Cell><Cell right>{p.retentionDays} days</Cell>
                <Cell right>{id === d.plan ? <span className="text-muted">Current plan</span> : id !== 'free' && d.configured && !d.hasSubscription && org.can('owner') && <Button size="sm" variant="primary" busy={busy === id} onClick={() => void visit(id, 'checkout', { plan: id })}>Subscribe to {p.name}</Button>}</Cell></tr>; })}
            </Table>
            {!d.configured ? <p className="mt-3 text-muted">Payments are not set up on this server, so plans cannot be bought here. An administrator of the server can change the plan.</p> : !org.can('owner') ? <p className="mt-3 text-muted">Only an organization owner can change the plan.</p> : <p className="mt-3 text-muted">Payment and invoices are handled by Stripe. Patch does not see your card.</p>}
          </Section>
        </>
      )}</State>
    </Page>
  );
}
