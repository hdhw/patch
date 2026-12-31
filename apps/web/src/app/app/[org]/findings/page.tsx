'use client';
import { CATEGORIES, SEVERITIES } from '@patch/core/shared';
import Link from 'next/link';
import { Filters, Pick, RepoPick, SearchBox } from '@/components/filters';
import { useOrg } from '@/components/session';
import { SeverityMark } from '@/components/status';
import { Button, Cell, Empty, Page, Pager, Segments, State, Table, Time } from '@/components/ui';
import { query, useApi } from '@/lib/api';
import { useFilters } from '@/lib/filters';
import { label } from '@/lib/format';
import type { FindingRow, List } from '@/lib/types';

// The page opens on security. The same list can show every category.
const START = { q: '', category: 'security', severity: '', repo: '', status: 'open' };
export default function Findings() {
  const org = useOrg(), f = useFilters(START);
  const state = useApi<List<FindingRow> & { open: Record<string, number> }>(`${org.api}/findings${query({ ...f.values, page: f.page })}`);
  const security = f.values.category === 'security';
  return (
    <Page title={security ? 'Security findings' : 'Findings'} description="A problem that shows up in several reviews of one pull request is listed once.">
      <Filters>
        <SearchBox label="Search title or path" value={f.values.q} onChange={(q) => f.set({ q })} />
        <Pick label="Category" all="Every category" value={f.values.category} onChange={(category) => f.set({ category })} options={CATEGORIES.map((c) => ({ value: c, label: label(c) }))} />
        <Pick label="Severity" all="Any severity" value={f.values.severity} onChange={(severity) => f.set({ severity })} options={SEVERITIES.map((s) => ({ value: s, label: `${label(s)}${state.data?.open[s] ? ` (${state.data.open[s]} open)` : ''}` }))} />
        <RepoPick value={f.values.repo} onChange={(repo) => f.set({ repo })} />
        <Segments label="Status" value={f.values.status} onChange={(status) => f.set({ status })} options={['open', 'resolved', 'dismissed', 'all'].map((s) => ({ value: s, label: label(s) }))} />
      </Filters>
      <State {...state} what="findings">{(d) => (d.items.length ? (
        <>
          <Table head={['Severity', 'Finding', ...(security ? [] : ['Category']), ...(f.values.status === 'open' ? [] : ['Status']), 'Pull request', { label: 'Found', right: true }]}>
            {d.items.map((x) => (
              <tr key={x.id} className="hover:bg-raised">
                <Cell><SeverityMark severity={x.severity} /></Cell>
                <Cell className="min-w-72"><Link href={`${org.base}/reviews/${x.reviewId}`} className="font-medium hover:underline">{x.title}</Link><span className="mt-0.5 block break-all font-mono text-[0.6875rem] text-muted">{x.path}:{x.startLine}</span></Cell>
                {!security && <Cell className="whitespace-nowrap">{label(x.category)}</Cell>}
                {f.values.status !== 'open' && <Cell>{label(x.status)}</Cell>}
                <Cell className="whitespace-nowrap text-muted">{x.repo} #{x.number}</Cell>
                <Cell right className="text-muted"><Time at={x.createdAt} /></Cell>
              </tr>
            ))}
          </Table>
          <Pager page={f.page} hasMore={d.hasMore} onPage={f.setPage} />
        </>
      ) : <Empty title={f.values.status === 'open' ? `No open ${security ? 'security ' : ''}findings${f.values.severity || f.values.repo || f.values.q ? ' match these filters' : ''}` : 'Nothing matches these filters'} action={f.filtered ? <Button onClick={() => f.set(START)}>Clear filters</Button> : <Button onClick={() => f.set({ category: '' })}>Show every category</Button>}>{!f.filtered && 'Findings come from reviews, static analysis, the secret scan and dependency advisories.'}</Empty>)}</State>
    </Page>
  );
}
