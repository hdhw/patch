'use client';
import { type RepoSettings, SEVERITIES } from '@patch/core/shared';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, useAction, useApi } from '@/lib/api';
import { int, label, plural, seconds } from '@/lib/format';
import type { Repo } from '@/lib/types';
import { EffortChoice } from './effort';
import { useOrg } from './session';
import { effortLabel, IndexState, live } from './status';
import { Button, Confirm, Failed, Field, Loading, Page, Panel, Section, Select, Textarea, TextLink, Time, Toggle } from './ui';

export function RepoPage({ id }: { id: string }) {
  const { data: repo, error, mutate } = useApi<Repo>(`/api/repos/${id}`, { refreshInterval: (r) => (live(r?.indexStatus) ? 2000 : 0) });
  if (!repo) return <div className="p-4 sm:p-8">{error ? <Failed error={error} retry={() => void mutate()} /> : <Loading what="the repository" />}</div>;
  return <Loaded repo={repo} reload={() => mutate()} />;
}

function Loaded({ repo, reload }: { repo: Repo; reload: () => Promise<unknown> }) {
  const org = useOrg(), router = useRouter(), { busy, run } = useAction(), admin = org.can('admin');
  const [s, setS] = useState<RepoSettings>(repo.settings), [paths, setPaths] = useState(repo.settings.excludedPaths.join('\n'));
  const next = { ...s, excludedPaths: paths.split('\n').map((p) => p.trim()).filter(Boolean) }, dirty = JSON.stringify(next) !== JSON.stringify(repo.settings);
  useEffect(() => { if (!dirty) return; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener('beforeunload', warn); return () => removeEventListener('beforeunload', warn); }, [dirty]);
  const set = (v: Partial<RepoSettings>) => setS({ ...s, ...v }), c = repo.config, e = c.effective;
  const save = () => run('save', async () => { await api(`/api/repos/${repo.id}`, 'PATCH', { settings: next }); await reload(); }, 'Settings saved');
  return (
    <Page title={repo.fullName} description={<>{repo.private ? 'Private' : 'Public'}, default branch <span className="font-mono text-xs">{repo.defaultBranch}</span></>} actions={<><Button asChild><Link href={`${org.base}/pulls?repo=${repo.id}`}>Pull requests</Link></Button><Button asChild><a href={repo.url} target="_blank" rel="noreferrer">GitHub<ExternalLink className="size-3.5" aria-hidden="true" /></a></Button></>}>
      {!repo.enabled ? (
        <Panel className="p-5"><h2 className="text-[0.9375rem] font-semibold">This repository is disconnected</h2><p className="mt-1 max-w-xl text-muted">Patch ignores its pull requests and stores nothing from it. Connecting indexes the default branch and turns reviews back on.</p>
          {admin ? <Button variant="primary" className="mt-4" busy={!!busy} onClick={() => void run('connect', async () => { await api(`/api/repos/${repo.id}`, 'PATCH', { enabled: true }); await reload(); }, 'Repository connected')}>Connect repository</Button> : <p className="mt-3">An organization admin can connect it.</p>}</Panel>
      ) : (
        <div className="grid gap-x-12 gap-y-9 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <form onSubmit={(ev) => { ev.preventDefault(); void save(); }} className="min-w-0">
            {c.error && <div role="alert" className="mb-6 rounded-md border border-line-strong px-3 py-2.5"><p className="font-medium text-critical">The configuration file is ignored</p><p className="mt-0.5 text-muted">{c.error}. The settings below apply until it is fixed.</p></div>}
            {c.present && !c.error && <p className="mb-6 rounded-md border border-line-strong px-3 py-2.5">This repository has a <code className="font-mono text-xs">.patch.yml</code>. Values in that file win over the ones here. In effect now: automatic reviews {e.autoReview ? 'on' : 'off'}, {effortLabel(e.effort)} effort, {label(e.minSeverity)} severity and up, at most {e.maxComments} comments.</p>}
            <fieldset disabled={!admin} className="contents">
              <Section title="When to review"><div className="grid gap-4"><Toggle label="Review pull requests automatically" hint="Runs when a pull request opens and when new commits arrive." checked={s.autoReview} disabled={!admin} onCheckedChange={(autoReview) => set({ autoReview })} /><Toggle label="Include drafts" hint="Otherwise the review waits until the pull request is ready." checked={s.reviewDrafts} disabled={!admin || !s.autoReview} onCheckedChange={(reviewDrafts) => set({ reviewDrafts })} /></div></Section>
              <Section title="Effort for automatic reviews" hint={<>Higher effort reads more code and runs more passes, so it takes longer and uses more tokens. <TextLink href="/docs/effort">How the levels differ</TextLink></>}><EffortChoice name="effort" value={s.effort} onChange={(effort) => set({ effort })} /></Section>
              <Section title="What to report">
                <div className="grid gap-5">
                  <Field label="Lowest severity to post" hint="Findings below this are dropped and do not reach GitHub.">{(p) => <Select {...p} className="w-48" value={s.minSeverity} onChange={(ev) => set({ minSeverity: ev.target.value as RepoSettings['minSeverity'] })}>{SEVERITIES.map((x) => <option key={x} value={x}>{label(x)}</option>)}</Select>}</Field>
                  <Field label="Paths to skip" hint="One glob per line, such as generated/**. Lock files, vendored code and build output are always skipped.">{(p) => <Textarea {...p} value={paths} onChange={(ev) => setPaths(ev.target.value)} rows={4} spellCheck={false} className="font-mono text-xs" />}</Field>
                  <Field label="Instructions for the reviewer" hint={`Conventions it should know, or things to leave alone. ${int(s.instructions.length)} of 4,000 characters.`}>{(p) => <Textarea {...p} maxLength={4000} value={s.instructions} onChange={(ev) => set({ instructions: ev.target.value })} rows={5} />}</Field>
                </div>
              </Section>
            </fieldset>
            {admin ? <div className="sticky bottom-0 mt-8 flex items-center gap-2 border-t border-line bg-bg py-3"><Button type="submit" variant="primary" busy={busy === 'save'} disabled={!dirty}>Save settings</Button>{dirty && <Button onClick={() => { setS(repo.settings); setPaths(repo.settings.excludedPaths.join('\n')); }}>Discard changes</Button>}</div> : <p className="mt-8 text-muted">Only organization admins can change these settings.</p>}
          </form>
          <aside className="grid content-start gap-8">
            <Section title="Index"><IndexState status={repo.indexStatus} />
              {repo.indexError && <p className="mt-1.5 break-words text-critical">{repo.indexError}</p>}
              {repo.indexStats && repo.indexedAt && <p className="mt-1.5 text-muted">{plural(repo.indexStats.files, 'file')} and {plural(repo.indexStats.symbols, 'symbol')} at {repo.indexedSha?.slice(0, 7)}, <Time at={repo.indexedAt} />. The last run read {plural(repo.indexStats.reindexed, 'changed file')} in {seconds(repo.indexStats.durationMs / 1000)}.</p>}
              <div className="mt-3 flex flex-wrap gap-2"><Button asChild size="sm"><Link href={`${org.base}/intelligence?repo=${repo.id}`}>Open intelligence</Link></Button>{admin && <Button size="sm" busy={busy === 'index'} disabled={live(repo.indexStatus)} onClick={() => void run('index', async () => { await api(`/api/repos/${repo.id}/index`, 'POST'); await reload(); }, 'Indexing started')}>Index again</Button>}</div>
            </Section>
            {admin && <Section title="Disconnect"><p className="mb-3 text-muted">Stops reviews and deletes what Patch stored from this repository.</p>
              <Confirm title={`Disconnect ${repo.fullName}?`} action="Disconnect and delete data" trigger={<Button variant="danger">Disconnect repository</Button>} onConfirm={async () => { const ok = await run('disconnect', () => api(`/api/repos/${repo.id}`, 'DELETE'), 'Repository disconnected'); if (ok) router.push(`${org.base}/repositories`); return ok; }}>
                <p>This deletes the code index, reviews, findings, fixes and chats for this repository. It cannot be undone.</p><p>Comments that are already on GitHub stay there. To remove Patch&apos;s access as well, change the repository selection on GitHub.</p>
              </Confirm></Section>}
          </aside>
        </div>
      )}
    </Page>
  );
}
