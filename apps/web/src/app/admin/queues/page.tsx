'use client';
import { useState } from 'react';
import { Pick } from '@/components/filters';
import { Badge, Button, Cell, Dialog, Empty, Page, Pager, Segments, State, Table, Time } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { useFilters } from '@/lib/filters';
import { int, label } from '@/lib/format';
import type { Job, List, Queue } from '@/lib/types';

const STATES = ['failed', 'waiting', 'active', 'delayed', 'completed'] as const;
export default function Queues() {
  const f = useFilters({ queue: 'reviews', state: 'failed' }), { queue, state } = f.values, { busy, run } = useAction(), [job, setJob] = useState<Job | null>(null);
  const { data: all, mutate } = useApi<{ queues: Queue[] }>('/api/admin/queues', { refreshInterval: 5000 });
  const jobs = useApi<List<Job>>(`/api/admin/queues/${queue}/jobs?state=${state}&page=${f.page}`, { refreshInterval: 5000, keepPreviousData: false });
  const counts = all?.queues.find((q) => q.name === queue);
  const retry = (j: Job) => run(j.id, async () => { await api(`/api/admin/queues/${queue}/jobs/${encodeURIComponent(j.id)}/retry`, 'POST'); setJob(null); await Promise.all([jobs.mutate(), mutate()]); }, 'Job queued again');
  return (
    <Page title="Queues and jobs" description="Jobs retry by themselves with a growing delay. A failed job has used up its attempts, or cannot succeed until something changes.">
      <div className="mb-3 flex flex-wrap gap-2">
        <Pick label="Queue" value={queue} onChange={(q) => f.set({ queue: q })} options={(all?.queues ?? [{ name: queue }]).map((q) => ({ value: q.name, label: label(q.name) }))} />
        <Segments label="State" value={state as (typeof STATES)[number]} onChange={(s) => f.set({ state: s })} options={STATES.map((s) => ({ value: s, label: `${label(s)}${counts ? ` ${int(counts[s])}` : ''}` }))} />
      </div>
      <State {...jobs} what="jobs">{(d) => (d.items.length ? <><Table head={['Job', 'Details', { label: 'Attempts', right: true }, { label: 'Queued', right: true }, { label: 'Actions', hide: true }]}>{d.items.map((j) => (
        <tr key={j.id}><Cell className="max-w-64"><button type="button" onClick={() => setJob(j)} className="tap block max-w-full truncate text-left font-mono text-xs text-accent-ink hover:underline">{j.id}</button></Cell><Cell className="max-w-96">{j.error ? <span className="line-clamp-2 break-words text-critical">{j.error}</span> : <code className="block truncate font-mono text-xs text-muted">{JSON.stringify(j.data)}</code>}</Cell><Cell right>{j.attempts}</Cell><Cell right className="text-muted"><Time at={j.queuedAt} /></Cell><Cell right><span className="inline-flex gap-1"><Button size="sm" variant="ghost" onClick={() => setJob(j)}>Inspect</Button>{state === 'failed' && <Button size="sm" busy={busy === j.id} onClick={() => void retry(j)}>Retry</Button>}</span></Cell></tr>))}</Table><Pager page={f.page} hasMore={d.hasMore} onPage={f.setPage} /></> : <Empty title={`No ${state} jobs in ${queue}`} />)}</State>
      <Dialog open={!!job} onOpenChange={(o) => !o && setJob(null)} title="Job" description={job?.id ?? ''} className="w-[min(46rem,calc(100vw-2rem))]">{job && (
        <div className="grid gap-4"><p className="flex flex-wrap gap-2"><Badge>{label(state)}</Badge><Badge>{job.attempts} attempts</Badge>{job.finishedAt && <span className="text-muted">Finished <Time at={job.finishedAt} /></span>}</p>
          <div><p className="mb-1 font-medium">Data</p><pre className="overflow-x-auto rounded-md border border-line bg-bg p-3 font-mono text-xs">{JSON.stringify(job.data, null, 2)}</pre></div>
          {job.error && <div><p className="mb-1 font-medium">Error</p><p className="break-words text-critical">{job.error}</p>{job.stack && <pre tabIndex={0} className="mt-2 max-h-64 overflow-auto rounded-md border border-line bg-bg p-3 font-mono text-[0.6875rem] text-muted">{job.stack}</pre>}</div>}
          {state === 'failed' && <div className="flex justify-end"><Button variant="primary" busy={busy === job.id} onClick={() => void retry(job)}>Retry job</Button></div>}</div>)}</Dialog>
    </Page>
  );
}
