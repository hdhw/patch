'use client';
import { PLAN_IDS, type PlanId, PLANS } from '@patch/core/shared';
import { SearchBox } from '@/components/filters';
import { Avatar, Badge, Button, Cell, Confirm, Empty, Page, Pager, Select, State, Table, Time } from '@/components/ui';
import { api, query, useAction, useApi } from '@/lib/api';
import { useFilters } from '@/lib/filters';
import { int } from '@/lib/format';
import type { List } from '@/lib/types';

interface Row { id: string; login: string; type: string; avatarUrl: string | null; plan: PlanId; suspended: boolean; connected: boolean; createdAt: string; hasSubscription: boolean; members: number; repositories: number; reviews30d: number }
export default function Organizations() {
  const f = useFilters({ q: '' }), { busy, run } = useAction(), state = useApi<List<Row>>(`/api/admin/orgs${query({ ...f.values, page: f.page })}`);
  const change = (o: Row, body: object, done: string) => run(o.id, async () => { await api(`/api/admin/orgs/${o.id}`, 'PATCH', body); await state.mutate(); }, done);
  return (
    <Page title="Organizations" description="GitHub accounts that have installed Patch.">
      <div className="mb-3"><SearchBox label="Search account" value={f.values.q} onChange={(q) => f.set({ q })} /></div>
      <State {...state} what="organizations">{(d) => (d.items.length ? <><Table head={['Account', 'Plan', { label: 'Members', right: true }, { label: 'Repositories', right: true }, { label: 'Reviews, 30 days', right: true }, { label: 'Joined', right: true }, { label: 'Actions', hide: true }]}>{d.items.map((o) => (
        <tr key={o.id}><Cell><span className="flex items-center gap-2.5"><Avatar src={o.avatarUrl} name={o.login} className="size-6" /><span className="font-medium">{o.login}</span>{!o.connected && <Badge>Not installed</Badge>}{o.suspended && <Badge className="text-critical">Suspended</Badge>}</span></Cell>
          <Cell>{o.hasSubscription ? <span title="Paid through Stripe. Change it there.">{PLANS[o.plan].name}, paid</span> : <Select aria-label={`Plan of ${o.login}`} value={o.plan} disabled={busy === o.id} onChange={(e) => void change(o, { plan: e.target.value }, `${o.login} is on the ${PLANS[e.target.value as PlanId].name} plan`)}>{PLAN_IDS.map((p) => <option key={p} value={p}>{PLANS[p].name}</option>)}</Select>}</Cell>
          <Cell right>{int(o.members)}</Cell><Cell right>{int(o.repositories)}</Cell><Cell right>{int(o.reviews30d)}</Cell><Cell right className="text-muted"><Time at={o.createdAt} /></Cell>
          <Cell right>{o.suspended ? <Button size="sm" onClick={() => void change(o, { suspended: false }, `${o.login} is active again`)}>Restore</Button> : <Confirm title={`Suspend ${o.login}?`} action="Suspend organization" onConfirm={() => change(o, { suspended: true }, `${o.login} is suspended`)} trigger={<Button size="sm">Suspend</Button>}><p>Reviews and chat stop for this organization. Its data stays.</p></Confirm>}</Cell></tr>))}</Table><Pager page={f.page} hasMore={d.hasMore} onPage={f.setPage} /></> : <Empty title={f.filtered ? 'No account matches this search' : 'No organization yet'} />)}</State>
    </Page>
  );
}
