'use client';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { StartReview } from '@/components/effort';
import { Filters, RepoPick, SearchBox } from '@/components/filters';
import { useOrg } from '@/components/session';
import { live, ReviewState } from '@/components/status';
import { Badge, Button, Cell, Empty, Page, Pager, Segments, State, Table, Time } from '@/components/ui';
import { api, query, useAction, useApi } from '@/lib/api';
import { useFilters } from '@/lib/filters';
import { int, label } from '@/lib/format';
import type { List, PullRow, RepoRow } from '@/lib/types';

const NONE = { q: '', state: 'open', repo: '' };
export default function Pulls() {
  const org = useOrg(), f = useFilters(NONE), { busy, run } = useAction();
  const { data: repos } = useApi<RepoRow[]>(`${org.api}/repos`);
  const state = useApi<List<PullRow>>(`${org.api}/pulls${query({ ...f.values, page: f.page })}`, { refreshInterval: (d) => (d?.items.some((p) => live(p.reviewStatus)) ? 3000 : 30_000) });
  const sync = () => run('sync', async () => {
    for (const r of (repos ?? []).filter((x) => x.enabled && (!f.values.repo || x.id === f.values.repo))) await api(`/api/repos/${r.id}/pulls/sync`, 'POST');
    await state.mutate();
  }, 'Pull requests are up to date');
  return (
    <Page title="Pull requests" description="New pull requests arrive by themselves. Load from GitHub to add older ones." actions={<Button busy={!!busy} disabled={!repos?.some((r) => r.enabled)} onClick={() => void sync()}>Load from GitHub</Button>}>
      <Filters>
        <SearchBox label="Search title, author or number" value={f.values.q} onChange={(q) => f.set({ q })} />
        <RepoPick value={f.values.repo} onChange={(repo) => f.set({ repo })} />
        <Segments label="State" value={f.values.state} onChange={(s) => f.set({ state: s })} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }, { value: 'all', label: 'All' }]} />
      </Filters>
      <State {...state} what="pull requests">{(d) => (d.items.length ? (
        <>
          <Table head={['Pull request', 'Branch', { label: 'Change', right: true }, 'Latest review', { label: 'Updated', right: true }, { label: 'Actions', hide: true }]}>
            {d.items.map((p) => (
              <tr key={p.id} className="hover:bg-raised">
                <Cell className="min-w-64"><a href={p.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">{p.title}<ExternalLink className="ml-1.5 inline size-3 text-faint" aria-label="Opens GitHub" /></a><span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">{p.repo} #{p.number} by {p.author}{p.draft && <Badge>Draft</Badge>}{p.state !== 'open' && <Badge>{label(p.state)}</Badge>}</span></Cell>
                <Cell className="max-w-48"><span className="block truncate font-mono text-xs text-muted" title={`${p.headRef} into ${p.baseRef}`}>{p.headRef}</span></Cell>
                <Cell right className="whitespace-nowrap text-xs">{p.additions !== null && <><span className="text-ok">+{int(p.additions)}</span> <span className="text-critical">-{int(p.deletions ?? 0)}</span></>}</Cell>
                <Cell>{p.reviewId && p.reviewStatus ? <Link href={`${org.base}/reviews/${p.reviewId}`} className="group inline-block"><span className="group-hover:underline"><ReviewState status={p.reviewStatus} stage={p.reviewStage} /></span><span className="block text-xs text-muted">{p.reviewStatus === 'completed' ? `${p.findings} open${p.reviewCurrent ? '' : ', newer commits since'}` : p.reviewStatus === 'failed' ? 'See what went wrong' : ''}</span></Link> : <span className="text-muted">Not reviewed</span>}</Cell>
                <Cell right className="text-muted"><Time at={p.updatedAt} /></Cell>
                <Cell right>{p.state === 'open' && !live(p.reviewStatus) && <StartReview pullId={p.id} title={p.title} effort={p.reviewEffort ?? repos?.find((r) => r.id === p.repoId)?.settings.effort} trigger={<Button size="sm">Review</Button>} />}</Cell>
              </tr>
            ))}
          </Table>
          <Pager page={f.page} hasMore={d.hasMore} onPage={f.setPage} />
        </>
      ) : f.filtered ? <Empty title="No pull request matches these filters" action={<Button onClick={() => f.set(NONE)}>Clear filters</Button>} /> : <Empty title="No open pull requests" action={<Button variant="primary" busy={!!busy} onClick={() => void sync()}>Load from GitHub</Button>}>Open one on GitHub and it shows up here within seconds, or load the ones that already exist.</Empty>)}</State>
    </Page>
  );
}
