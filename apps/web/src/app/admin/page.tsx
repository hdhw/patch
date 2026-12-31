'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Cell, Page, Section, State, Table, TextLink } from '@/components/ui';
import { WorkerTable, type Worker } from '@/components/workers';
import { useApi } from '@/lib/api';
import { int, label, plural } from '@/lib/format';
import type { Queue } from '@/lib/types';

interface Overview { users: { total: number; active: number }; orgs: { total: number; connected: number }; repositories: { total: number; indexed: number }; reviews24h: Record<string, number>; queues: Queue[]; workers: Worker[]; webhooks: { failed: number; waiting: number } }
export default function AdminOverview() {
  const state = useApi<Overview>('/api/admin/overview', { refreshInterval: 5000 });
  return (
    <Page title="Platform overview" description="Work that is stuck comes first.">
      <State {...state} what="the platform overview">{(d) => {
        const problems: ReactNode[] = [
          ...(d.workers.length ? [] : ['No worker is running, so reviews and indexing wait in the queue.']),
          ...d.queues.filter((q) => q.failed).map((q) => <>{plural(q.failed, 'failed job')} in {q.name}. <TextLink href={`/admin/queues?queue=${q.name}&state=failed`}>Inspect</TextLink></>),
          ...(d.webhooks.failed ? [<>{plural(d.webhooks.failed, 'webhook')} failed in the last 7 days. <TextLink href="/admin/health">Inspect</TextLink></>] : []),
        ];
        return (
          <>
            <Section title="Needs attention">{problems.length ? <ul className="overflow-hidden rounded-md border border-line bg-panel">{problems.map((p, i) => <li key={i} className="border-b border-line px-3 py-2.5 last:border-0">{p}</li>)}</ul> : <p className="rounded-md border border-dashed border-line-strong px-4 py-5 text-muted">Nothing. Workers are running and no job has failed.</p>}</Section>
            <Section title="Queues" actions={<TextLink href="/admin/queues">Open queues</TextLink>}><Table head={['Queue', ...['Waiting', 'Active', 'Delayed', 'Failed'].map((l) => ({ label: l, right: true }))]}>{d.queues.map((q) => <tr key={q.name}><Cell><Link href={`/admin/queues?queue=${q.name}`} className="font-medium hover:underline">{label(q.name)}</Link></Cell><Cell right>{int(q.waiting)}</Cell><Cell right>{int(q.active)}</Cell><Cell right>{int(q.delayed)}</Cell><Cell right className={q.failed ? 'text-critical' : ''}>{int(q.failed)}</Cell></tr>)}</Table></Section>
            <Section title="Workers"><WorkerTable rows={d.workers} /></Section>
            <Section title="Size"><dl className="grid gap-x-10 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">{[['Users', `${int(d.users.total)}, ${int(d.users.active)} active this week`], ['Organizations', `${int(d.orgs.total)}, ${int(d.orgs.connected)} connected`], ['Repositories', `${int(d.repositories.total)}, ${int(d.repositories.indexed)} indexed`], ['Reviews in 24 hours', Object.entries(d.reviews24h).map(([s, n]) => `${n} ${s}`).join(', ') || 'None']].map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="mt-0.5 font-medium">{v}</dd></div>)}</dl></Section>
          </>
        );
      }}</State>
    </Page>
  );
}
