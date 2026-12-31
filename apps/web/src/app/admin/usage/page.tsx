'use client';
import { DailyBars } from '@/components/chart';
import { Cell, Page, Section, State, Table, Time } from '@/components/ui';
import { Cost, DaysPick, ModelTable, TokenChart } from '@/components/usage';
import { useApi } from '@/lib/api';
import { useFilters } from '@/lib/filters';
import { int, label } from '@/lib/format';
import type { ModelUsage } from '@/lib/types';

interface Usage { days: { day: string; input: number; output: number; cost: number | null }[]; byModel: ModelUsage[]; byOrg: { org: string | null; calls: number; input: number; output: number; cost: number | null; unpriced: number }[]; errors: { provider: string; model: string; purpose: string; error: string | null; createdAt: string }[] }
export default function AdminUsage() {
  const f = useFilters({ days: '30' }), state = useApi<Usage>(`/api/admin/usage?days=${f.values.days}`);
  return (
    <Page title="Usage and cost" description="Tokens are reported by the providers. Costs are estimates from the prices you entered, so the provider's invoice is the reference." actions={<DaysPick days={f.values.days} onChange={(days) => f.set({ days })} />}>
      <State {...state} what="usage" rows={8}>{(d) => (
        <>
          <Section title="How many tokens were used each day?"><TokenChart days={d.days} /></Section>
          {d.days.some((x) => x.cost) && <Section title="What did they cost, in US cents?" hint="Estimate. Calls to models without a price are left out."><DailyBars rows={d.days.map((x) => ({ day: x.day, cost: Math.round((x.cost ?? 0) * 100) }))} unit="cents" caption="Estimated cost per day in US cents" series={[{ key: 'cost', label: 'Estimated cost', color: 'var(--chart-1)' }]} /></Section>}
          <Section title="Models"><ModelTable rows={d.byModel} /></Section>
          <Section title="Organizations" hint="The 25 with the most calls.">{d.byOrg.length ? <Table head={['Organization', { label: 'Calls', right: true }, { label: 'Input tokens', right: true }, { label: 'Output tokens', right: true }, { label: 'Cost (estimate)', right: true }]}>{d.byOrg.map((o) => <tr key={o.org ?? ''}><Cell className="font-medium">{o.org ?? 'Deleted organization'}</Cell><Cell right>{int(o.calls)}</Cell><Cell right>{int(o.input)}</Cell><Cell right>{int(o.output)}</Cell><Cell right><Cost cost={o.cost} unpriced={o.unpriced} /></Cell></tr>)}</Table> : <p className="text-muted">No calls in this period.</p>}</Section>
          <Section title="Latest failed calls">{d.errors.length ? <Table head={['Model', 'Step', 'Error', { label: 'When', right: true }]}>{d.errors.map((e, i) => <tr key={i}><Cell>{e.model}<span className="block text-xs text-muted">{e.provider}</span></Cell><Cell>{label(e.purpose)}</Cell><Cell className="max-w-md break-words text-critical">{e.error}</Cell><Cell right className="text-muted"><Time at={e.createdAt} /></Cell></tr>)}</Table> : <p className="text-muted">None in this period.</p>}</Section>
        </>
      )}</State>
    </Page>
  );
}
