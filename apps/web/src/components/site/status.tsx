'use client';
import { Check, CircleAlert } from 'lucide-react';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { COMPONENT } from '@/lib/components';
import { day } from '@/lib/format';
import type { Status } from '@/lib/types';
import { Button, Loading, Time } from '../ui';

const level = (u: number | null) => (u === null ? 'bg-line' : u >= 0.995 ? 'bg-ok' : u >= 0.95 ? 'bg-medium' : 'bg-critical');
const percent = (u: number) => `${(Math.floor(u * 10_000) / 100).toFixed(u === 1 ? 0 : 2)}%`;
export function StatusView() {
  const { data: d, error, mutate } = useApi<Status>('/api/status', { refreshInterval: 60_000 });
  const down = d?.components.filter((c) => !c.ok) ?? [];
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">{error && !d ? 'Patch is not answering' : !d ? 'Status' : !down.length ? 'Everything is working' : down.length === d.components.length ? 'Patch is down' : `${down.map((c) => COMPONENT[c.component]?.name ?? c.component).join(' and ')} ${down.length === 1 && !/s$/.test(COMPONENT[down[0]!.component]?.name ?? '') ? 'is' : 'are'} not working`}</h1>
      {error && !d && <div className="mt-3"><p className="text-[0.9375rem] text-muted">This page could not reach the API, so signing in and reading reviews will not work either.</p><Button className="mt-4" onClick={() => void mutate()}>Check again</Button></div>}
      {!d && !error && <div className="mt-8"><Loading what="the current status" /></div>}
      {d && <>
        <p className="mt-2 text-[0.9375rem] text-muted">Checked <Time at={d.checkedAt} />. The page checks again every minute.</p>
        <ul className="mt-9 divide-y divide-line border-y border-line">{d.components.map((c) => { const known = c.history.filter((h) => h.uptime !== null), c2 = COMPONENT[c.component]; return (
          <li key={c.component} className="py-5">
            <div className="flex items-start justify-between gap-4"><div><h2 className="text-[0.9375rem] font-medium">{c2?.name ?? c.component}</h2><p className="text-muted">{c2?.about}</p></div>
              <span className={cn('inline-flex shrink-0 items-center gap-1.5', c.ok ? 'text-ok' : 'text-critical')}>{c.ok ? <Check className="size-3.5" aria-hidden="true" /> : <CircleAlert className="size-3.5" aria-hidden="true" />}{c.ok ? 'Working' : 'Not working'}</span></div>
            <div aria-hidden="true" className="mt-3 flex h-7 gap-px sm:gap-0.5">{c.history.map((h) => <span key={h.day} title={`${day(h.day)}: ${h.uptime === null ? 'no checks recorded' : `${percent(h.uptime)} of checks passed`}`} className={cn('min-w-0 flex-1 rounded-[1px]', level(h.uptime))} />)}</div>
            <p className="mt-1.5 flex justify-between text-xs text-muted"><span>90 days ago</span><span>{known.length ? `${percent(known.reduce((a, h) => a + h.uptime!, 0) / known.length)} of checks passed on the ${known.length === 1 ? 'one day' : `${known.length} days`} with data` : 'No checks recorded yet'}</span><span>Today</span></p>
          </li>); })}</ul>
        <p className="mt-5 text-muted">A bar is one day. Gray means that nothing was recorded that day, for example before this server was set up.</p>
      </>}
    </>
  );
}
