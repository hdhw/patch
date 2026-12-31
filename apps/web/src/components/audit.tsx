'use client';
import { useState } from 'react';
import { query, useApi } from '@/lib/api';
import { label } from '@/lib/format';
import type { Audit, List } from '@/lib/types';
import { SearchBox } from './filters';
import { Cell, Empty, Pager, State, Table, Time } from './ui';

const action = (a: string) => label(a.replace('.', ' '));
export function AuditLog({ path, search }: { path: string; search?: boolean }) {
  const [page, setPage] = useState(1), [q, setQ] = useState('');
  const state = useApi<List<Audit>>(`${path}${query({ page, q })}`);
  return (
    <>
      {search && <div className="mb-3"><SearchBox label="Search person, action or target" value={q} onChange={(v) => { setQ(v); setPage(1); }} /></div>}
      <State {...state} what="the audit log">{(d) => (d.items.length ? <><Table head={['Action', ...(search ? ['Organization'] : []), 'Target', 'By', ...(search ? ['Address'] : []), { label: 'When', right: true }]}>{d.items.map((a) => (
        <tr key={a.id}><Cell className="font-medium">{action(a.action)}</Cell>{search && <Cell className="text-muted">{a.org}</Cell>}<Cell className="min-w-52"><span className="break-words">{a.target}</span>{a.detail && Object.keys(a.detail).length > 0 && <code className="block max-w-96 truncate font-mono text-[0.6875rem] text-muted" title={JSON.stringify(a.detail, null, 2)}>{JSON.stringify(a.detail)}</code>}</Cell><Cell>{a.actor}</Cell>{search && <Cell className="font-mono text-xs text-muted">{a.ip}</Cell>}<Cell right className="text-muted"><Time at={a.createdAt} /></Cell></tr>))}</Table><Pager page={page} hasMore={d.hasMore} onPage={setPage} /></> : <Empty title={q ? 'Nothing matches this search' : 'Nothing recorded yet'}>{!q && 'Changes to settings, members, providers and fixes are recorded here.'}</Empty>)}</State>
    </>
  );
}
