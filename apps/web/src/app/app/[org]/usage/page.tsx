'use client';
import { EFFORTS } from '@patch/core/shared';
import { Meter } from '@/components/chart';
import { useOrg } from '@/components/session';
import { effortLabel } from '@/components/status';
import { Cell, Page, Section, State, Table } from '@/components/ui';
import { DaysPick, ModelTable, TokenChart } from '@/components/usage';
import { useApi } from '@/lib/api';
import { useFilters } from '@/lib/filters';
import { int, seconds } from '@/lib/format';
import type { Usage } from '@/lib/types';

const SOURCE = { ai: 'Model review', semgrep: 'Static analysis', syntax: 'Parser', secrets: 'Secret scan', dependencies: 'Advisory database' };
export default function UsagePage() {
  const org = useOrg(), f = useFilters({ days: '30' });
  const state = useApi<Usage>(`${org.api}/usage?days=${f.values.days}`);
  return (
    <Page title="Usage and analytics" description="Token counts are the ones the providers report. Costs are estimates from the prices set for each model." actions={<DaysPick days={f.values.days} onChange={(days) => f.set({ days })} />}>
      <State {...state} what="usage" rows={8}>{(d) => (
        <>
          <div className="mb-9 max-w-md"><Meter label="Reviews this month" used={d.quota.used} limit={d.quota.limit} /></div>
          <Section title="How many tokens were used each day?"><TokenChart days={d.days} /></Section>
          <Section title="Models"><ModelTable rows={d.byModel} /></Section>
          <div className="mt-9 grid gap-x-12 gap-y-9 lg:grid-cols-2">
            <Section title="What does each effort level cost you?" hint="Completed reviews only." className="mt-0">{d.byEffort.length ? <Table head={['Effort', { label: 'Reviews', right: true }, { label: 'Median time', right: true }, { label: 'Tokens per review', right: true }]}>{EFFORTS.flatMap((e) => d.byEffort.filter((x) => x.effort === e)).map((e) => <tr key={e.effort}><Cell>{effortLabel(e.effort)}</Cell><Cell right>{int(e.reviews)}</Cell><Cell right>{e.seconds === null ? '' : seconds(e.seconds)}</Cell><Cell right>{int(Math.round(e.tokens / e.reviews))}</Cell></tr>)}</Table> : <p className="text-muted">No review finished in this period.</p>}</Section>
            <Section title="Which checks find problems you act on?" hint="Dismissed findings show where a check is too noisy." className="mt-0">{d.sources.length ? <Table head={['Source', { label: 'Open', right: true }, { label: 'Resolved', right: true }, { label: 'Dismissed', right: true }]}>{[...new Set(d.sources.map((s) => s.source))].map((source) => <tr key={source}><Cell>{SOURCE[source]}</Cell>{(['open', 'resolved', 'dismissed'] as const).map((st) => <Cell key={st} right>{int(d.sources.find((s) => s.source === source && s.status === st)?.n ?? 0)}</Cell>)}</tr>)}</Table> : <p className="text-muted">No findings in this period.</p>}</Section>
          </div>
        </>
      )}</State>
    </Page>
  );
}
