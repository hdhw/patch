'use client';
import { ExternalLink, Lock } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useOrg } from '@/components/session';
import { effortLabel, IndexState, live } from '@/components/status';
import { Button, Cell, Empty, Input, Page, State, Table, Time } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import type { Org, RepoRow } from '@/lib/types';

export default function Repositories() {
  const org = useOrg(), installed = useSearchParams().has('installed'), { busy, run } = useAction(), [q, setQ] = useState('');
  const state = useApi<RepoRow[]>(`${org.api}/repos`, { refreshInterval: (d) => (d?.some((r) => live(r.indexStatus)) || (installed && !d?.length) ? 2000 : 60_000) });
  const { data: info } = useApi<Org>(org.api);
  const connect = (r: RepoRow) => run(r.id, async () => { await api(`/api/repos/${r.id}`, 'PATCH', { enabled: true }); await state.mutate(); }, `${r.fullName} is connected`);
  const manage = info?.installationUrl && <Button asChild><a href={info.installationUrl} target="_blank" rel="noreferrer">Choose repositories on GitHub<ExternalLink className="size-3.5" aria-hidden="true" /></a></Button>;
  return (
    <Page title="Repositories" description="Patch sees the repositories you granted to the GitHub App. Connected ones are indexed and reviewed." actions={<>{manage}<Button busy={busy === 'sync'} onClick={() => void run('sync', async () => { await api('/api/me/sync', 'POST'); await state.mutate(); }, 'Access is up to date')}>Refresh access</Button></>}>
      {installed && <p role="status" className="mb-4 rounded-md border border-line-strong bg-accent-wash px-3 py-2.5">Patch is installed. It is indexing your repositories now, and it reviews the next pull request that opens. To review an existing one, go to <Link href={`${org.base}/pulls`} className="text-accent-ink underline">pull requests</Link> and load them from GitHub.</p>}
      <State {...state} what="repositories">{(rows) => {
        const shown = rows.filter((r) => r.fullName.toLowerCase().includes(q.toLowerCase()));
        if (!rows.length) return <Empty title={installed ? 'Waiting for GitHub to send the repository list' : 'No repositories here'} action={org.connected ? manage : <Button asChild variant="primary"><a href="/api/install">Install on GitHub</a></Button>}>{org.connected ? 'You see a repository when both the GitHub App and your GitHub account can read it.' : 'Install the GitHub App on this account to choose repositories.'}</Empty>;
        return (
          <>
            {rows.length > 8 && <Input type="search" aria-label="Filter repositories" placeholder="Filter repositories" value={q} onChange={(e) => setQ(e.target.value)} className="mb-3 sm:w-64" />}
            {shown.length ? <Table head={['Repository', 'Automatic reviews', 'Index', { label: 'Open findings', right: true }, { label: 'Open pull requests', right: true }, { label: 'Last review', right: true }, { label: 'Actions', hide: true }]}>
              {shown.map((r) => (
                <tr key={r.id} className="hover:bg-raised">
                  <Cell className="min-w-52"><Link href={`${org.base}/repositories/${r.id}`} className="font-medium hover:underline">{r.fullName}</Link>{r.private && <Lock className="ml-1.5 inline size-3 text-faint" aria-label="Private" />}<span className="block text-xs text-muted">{r.language ?? ''}</span></Cell>
                  <Cell>{r.enabled ? r.settings.autoReview ? `On, ${effortLabel(r.settings.effort)}` : 'Off' : <span className="text-muted">Disconnected</span>}</Cell>
                  <Cell>{r.enabled && <IndexState status={r.indexStatus} />}</Cell>
                  <Cell right>{r.enabled && r.openFindings}</Cell><Cell right>{r.enabled && r.openPulls}</Cell>
                  <Cell right className="text-muted">{r.enabled && <Time at={r.lastReviewAt} />}</Cell>
                  <Cell right>{r.enabled ? <Button asChild size="sm"><Link href={`${org.base}/repositories/${r.id}`}>Configure</Link></Button> : org.can('admin') && <Button size="sm" variant="primary" busy={busy === r.id} onClick={() => void connect(r)}>Connect</Button>}</Cell>
                </tr>
              ))}
            </Table> : <Empty title={`No repository matches "${q}"`} action={<Button onClick={() => setQ('')}>Clear filter</Button>} />}
          </>
        );
      }}</State>
    </Page>
  );
}
