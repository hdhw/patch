'use client';
import { ExternalLink } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Bars } from '@/components/chart';
import { Code } from '@/components/code';
import { RepoPick } from '@/components/filters';
import { useOrg } from '@/components/session';
import { IndexState, live } from '@/components/status';
import { Badge, Button, Dialog, Empty, Failed, Input, Loading, Page, Section, State, TextLink, Time } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useFilters } from '@/lib/filters';
import { compact, int, label, plural } from '@/lib/format';
import type { FileInfo, Hit, Intelligence, RepoRow } from '@/lib/types';

export default function IntelligencePage() {
  const org = useOrg(), f = useFilters({ repo: '' }), repos = useApi<RepoRow[]>(`${org.api}/repos`);
  const ready = repos.data?.filter((r) => r.enabled) ?? [], id = f.values.repo || ready[0]?.id;
  return (
    <Page title="Repository intelligence" description="What Patch knows about the code before it reviews a change." actions={ready.length > 1 && <RepoPick value={id ?? ''} onChange={(repo) => f.set({ repo })} all="" />}>
      <State {...repos} what="repositories">{() => (id ? <Repo key={id} id={id} /> : <Empty title="No repository is connected" action={<Button asChild variant="primary"><a href={`${org.base}/repositories`}>Choose repositories</a></Button>}>Connect one, and Patch indexes its default branch.</Empty>)}</State>
    </Page>
  );
}

function Repo({ id }: { id: string }) {
  const org = useOrg(), state = useApi<Intelligence>(`/api/repos/${id}/intelligence`, { refreshInterval: (d) => (live(d?.indexStatus) ? 2000 : 0) });
  const [file, setFile] = useState<string | null>(null);
  return (
    <State {...state} what="the index" rows={8}>{(d) => {
      if (!d.profile) return <Empty title={d.indexStatus === 'failed' ? 'Indexing failed' : live(d.indexStatus) ? 'Indexing is running' : 'This repository is not indexed'} action={!live(d.indexStatus) && <Button asChild><a href={`${org.base}/repositories/${id}`}>Open repository settings</a></Button>}>{d.indexError ?? (live(d.indexStatus) ? 'This page updates when it finishes.' : 'Start it from the repository settings.')}</Empty>;
      const p = d.profile, bytes = p.languages.reduce((a, l) => a + l.bytes, 0);
      const open = (path: string) => <button type="button" onClick={() => setFile(path)} className="tap break-all text-left font-mono text-xs text-accent-ink underline-offset-3 hover:underline">{path}</button>;
      return (
        <>
          <p className="mb-6 flex flex-wrap gap-x-4 gap-y-1 text-muted"><IndexState status={d.indexStatus} />{d.stats && <span>{plural(d.stats.files, 'file')}, {plural(d.stats.symbols, 'symbol')}, {d.stats.embedded ? `${compact(d.stats.embedded)} sections embedded in the last run` : 'keyword and symbol search'}</span>}<span>Commit <span className="font-mono text-xs">{d.indexedSha?.slice(0, 7)}</span>, <Time at={d.indexedAt} /></span>{d.stats?.truncated && <span className="text-medium">The repository is larger than the index limit, so some files are missing.</span>}</p>
          <SearchCode id={id} open={open} />
          <div className="mt-9 grid gap-x-12 gap-y-9 lg:grid-cols-2">
            <Block title="Which files does the most code depend on?" empty={!p.keyFiles.length && 'No file is imported by another one.'}>
              <ul className="grid gap-3">{p.keyFiles.slice(0, 10).map((k) => <li key={k.path}><div className="flex justify-between gap-4">{open(k.path)}<span className="shrink-0 text-muted">{plural(k.importedBy, 'importer')}</span></div><p className="mt-0.5 truncate font-mono text-[0.6875rem] text-muted">{d.symbols.filter((s) => s.path === k.path).map((s) => s.name).slice(0, 6).join(', ')}</p></li>)}</ul>
            </Block>
            <div className="grid content-start gap-9">
              <Block title="Languages" hint="Share of indexed bytes." empty={!p.languages.length && 'No supported language was found.'}><Bars rows={p.languages.slice(0, 8).map((l) => ({ label: l.name, value: (l.bytes / bytes) * 100 }))} format={(n) => `${n < 1 ? '<1' : Math.round(n)}%`} /></Block>
              <Block title="Conventions" hint="Detected from configuration files and code." empty={!p.conventions.length && 'None detected.'}><ul className="list-disc pl-4 text-muted">{p.conventions.map((c) => <li key={c}>{c}</li>)}</ul></Block>
            </div>
            <Block title="How is the code organized?" empty={!p.areas.length && 'All files are at the top level.'}><Bars rows={p.areas.slice(0, 10).map((a) => ({ label: a.path === '.' ? 'Top level' : a.path, value: a.files }))} format={(n) => plural(n, 'file')} />{p.entryPoints.length > 0 && <p className="mt-4 text-muted">Entry points: {p.entryPoints.slice(0, 8).map((e, i) => <span key={e}>{i > 0 && ', '}{open(e)}</span>)}</p>}</Block>
            <Block title="Where have problems been found before?" empty={!d.history.length && 'Reviews have not found anything here yet.'}><ul className="grid gap-2">{d.history.map((h) => <li key={h.path} className="flex justify-between gap-4">{open(h.path)}<span className="shrink-0 text-muted">{plural(h.total, 'finding')}, {h.open} open</span></li>)}</ul></Block>
          </div>
          <Section title="Dependencies" hint="Read from manifests and lock files. Reviews check changed ones against the OSV advisory database.">
            {p.dependencies.length ? <details><summary className="tap w-fit text-accent-ink">Show {plural(p.dependencies.length, 'dependency', 'dependencies')}</summary><ul className="mt-3 grid gap-x-8 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">{p.dependencies.map((x) => <li key={x.manifest + x.name} className="flex justify-between gap-3 border-b border-line py-1"><span className="truncate" title={`${x.name} in ${x.manifest}`}>{x.name}{x.dev && <Badge className="ml-2">dev</Badge>}</span><span className="truncate font-mono text-xs text-muted">{x.version}</span></li>)}</ul></details> : <p className="text-muted">No supported manifest was found.</p>}
          </Section>
          <Dialog open={!!file} onOpenChange={(o) => !o && setFile(null)} title={file?.split('/').pop() ?? ''} description={file ?? ''} className="w-[min(44rem,calc(100vw-2rem))]">{file && <FileView id={id} path={file} open={open} />}</Dialog>
        </>
      );
    }}</State>
  );
}
const Block = ({ title, hint, empty, children }: { title: string; hint?: string; empty: string | false; children: ReactNode }) => <Section title={title} hint={hint} className="mt-0 min-w-0">{empty ? <p className="text-muted">{empty}</p> : children}</Section>;

function SearchCode({ id, open }: { id: string; open: (path: string) => ReactNode }) {
  const start = useSearchParams().get('q') ?? '', [text, setText] = useState(start), [q, setQ] = useState(start.trim());
  const { data, error, isLoading } = useApi<Hit[]>(q.length > 1 ? `/api/repos/${id}/search?q=${encodeURIComponent(q)}` : null, { keepPreviousData: false });
  const via = { symbol: 'Symbol match', text: 'Text match', semantic: 'Similar meaning' } as const;
  return (
    <section aria-label="Code search">
      <form role="search" onSubmit={(e: FormEvent) => { e.preventDefault(); setQ(text.trim()); }} className="flex max-w-2xl gap-2"><Input type="search" minLength={2} maxLength={300} aria-label="Search the code" placeholder="A function name, or what the code does" value={text} onChange={(e) => { setText(e.target.value); if (!e.target.value) setQ(''); }} /><Button type="submit" variant="primary" disabled={text.trim().length < 2}>Search code</Button></form>
      {q && <div className="mt-4">{error ? <Failed error={error} /> : isLoading ? <Loading what="results" rows={3} /> : data?.length ? <ul className="grid gap-3">{data.map((h) => <li key={h.path + h.startLine}><p className="mb-1 flex flex-wrap items-center gap-x-3">{open(h.path)}<span className="text-xs text-muted">Lines {h.startLine} to {h.endLine}{h.symbol && `, ${h.symbol}`}</span><span className="text-xs text-muted">{via[h.via]}</span></p><Code code={h.content.split('\n').slice(0, 12).join('\n')} lang={h.path} start={h.startLine} /></li>)}</ul> : <p className="text-muted">Nothing found for &quot;{q}&quot;. Try the name of a function, class or file.</p>}</div>}
    </section>
  );
}
function FileView({ id, path, open }: { id: string; path: string; open: (path: string) => ReactNode }) {
  const state = useApi<FileInfo>(`/api/repos/${id}/file?path=${encodeURIComponent(path)}`, { keepPreviousData: false });
  return (
    <State {...state} what="the file" rows={3}>{(f) => (
      <div className="grid gap-5">
        <p className="flex flex-wrap gap-x-4 text-muted"><span>{f.language}</span><span>{int(f.lines)} lines</span><TextLink href={f.url} target="_blank" rel="noreferrer">Open on GitHub<ExternalLink className="ml-1 inline size-3" aria-hidden="true" /></TextLink></p>
        <div><h3 className="mb-1.5 font-semibold">Symbols</h3>{f.symbols.length ? <ul className="grid gap-1">{f.symbols.map((s) => <li key={s.name + s.startLine} className="flex gap-3"><span className="w-16 shrink-0 text-muted">{label(s.kind)}</span><code className="min-w-0 flex-1 truncate font-mono text-xs" title={s.signature}>{s.signature}</code><span className="tabular-nums text-muted">{s.startLine}</span></li>)}</ul> : <p className="text-muted">No symbols.</p>}</div>
        <div className="grid gap-5 sm:grid-cols-2"><div><h3 className="mb-1.5 font-semibold">Imports</h3>{f.imports.length ? <ul className="grid gap-1">{f.imports.map((i) => <li key={i.specifier}>{i.path ? open(i.path) : <span className="break-all font-mono text-xs text-muted">{i.specifier}</span>}</li>)}</ul> : <p className="text-muted">None.</p>}</div><div><h3 className="mb-1.5 font-semibold">Imported by</h3>{f.importedBy.length ? <ul className="grid gap-1">{f.importedBy.map((p) => <li key={p}>{open(p)}</li>)}</ul> : <p className="text-muted">Nothing in this repository.</p>}</div></div>
      </div>
    )}</State>
  );
}
