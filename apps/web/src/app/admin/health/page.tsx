'use client';
import { Check, CircleAlert } from 'lucide-react';
import { Cell, Page, Section, State, Table, Time } from '@/components/ui';
import { type Worker, WorkerTable } from '@/components/workers';
import { useApi } from '@/lib/api';
import { COMPONENT } from '@/lib/components';
import type { Component } from '@/lib/types';

interface Health { checkedAt: string; components: Component[]; workers: Worker[]; failedWebhooks: { id: string; source: string; event: string; error: string | null; receivedAt: string }[]; analyzerConfigured: boolean }
export default function HealthPage() {
  const state = useApi<Health>('/api/admin/health', { refreshInterval: 15_000 });
  return (
    <Page title="Service health" description={state.data ? <>Checked <Time at={state.data.checkedAt} />, and again every 15 seconds.</> : 'Checked when this page opens.'}>
      <State {...state} what="health checks">{(d) => (
        <>
          <Section title="Components"><Table head={['Component', 'State', { label: 'Answered in', right: true }]}>{d.components.map((c) => <tr key={c.component}><Cell className="font-medium">{COMPONENT[c.component]?.name ?? c.component}</Cell><Cell>{c.ok ? <span className="inline-flex items-center gap-1.5 text-ok"><Check className="size-3.5" aria-hidden="true" />Working</span> : <span className="inline-flex items-center gap-1.5 text-critical"><CircleAlert className="size-3.5" aria-hidden="true" />Not working</span>}</Cell><Cell right>{c.latencyMs === null ? '' : `${c.latencyMs} ms`}</Cell></tr>)}</Table>
            {!d.analyzerConfigured && <p className="mt-2 text-muted">Static analysis is off because ANALYZER_URL is not set. Reviews run without Semgrep.</p>}</Section>
          <Section title="Workers"><WorkerTable rows={d.workers} /></Section>
          <Section title="Failed webhooks" hint="Retry them from the webhooks queue.">{d.failedWebhooks.length ? <Table head={['Event', 'Error', { label: 'Received', right: true }]}>{d.failedWebhooks.map((w) => <tr key={w.id}><Cell>{w.source} {w.event}</Cell><Cell className="max-w-md break-words text-critical">{w.error}</Cell><Cell right className="text-muted"><Time at={w.receivedAt} /></Cell></tr>)}</Table> : <p className="text-muted">None.</p>}</Section>
        </>
      )}</State>
    </Page>
  );
}
