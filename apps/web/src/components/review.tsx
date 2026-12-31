'use client';
import { SEVERITIES, type Severity } from '@patch/core/shared';
import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, useAction, useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { int, label, plural, seconds, usd } from '@/lib/format';
import type { DiffFile, Finding, Fix, Review } from '@/lib/types';
import { Code } from './code';
import { FileDiff, type Note, useOpenFiles } from './diff';
import { StartReview } from './effort';
import { FixCard } from './fix';
import { Markdown } from './markdown';
import { effortLabel, live, ReviewState, SeverityMark } from './status';
import { Badge, Button, Confirm, Dialog, Failed, Field, Loading, Menu, MenuItem, Panel, Segments, Textarea, Time, scrollable } from './ui';

const SOURCE = { ai: 'Model review', semgrep: 'Static analysis', syntax: 'Parser', secrets: 'Secret scan', dependencies: 'Advisory database' } as const;

export function ReviewPage({ id }: { id: string }) {
  const { data: review, error, mutate } = useApi<Review>(`/api/reviews/${id}`, { refreshInterval: (r) => (live(r?.status) ? 1500 : 0) });
  const started = !!review?.startedAt;
  const { data: diff, error: diffError, mutate: loadDiff } = useApi<{ files: DiffFile[]; unavailable: string | null }>(started ? `/api/reviews/${id}/files` : null, { revalidateOnFocus: false });
  // The base commit is stored a moment after the review starts.
  useEffect(() => { if (diff?.unavailable && review && review.stage !== 'fetch') void loadDiff(); }, [review?.stage, review?.status]);
  if (!review) return <div className="p-4 sm:p-8">{error ? <Failed error={error} retry={() => void mutate()} /> : <Loading what="the review" rows={8} />}</div>;
  return <Loaded review={review} diff={diff} diffError={diffError} reload={() => mutate()} />;
}

function Loaded({ review, diff, diffError, reload }: { review: Review; diff: { files: DiffFile[]; unavailable: string | null } | undefined; diffError: Error | undefined; reload: () => Promise<unknown> }) {
  const router = useRouter(), { busy, run } = useAction();
  const base = `/app/${review.org}`, running = live(review.status), pull = review.pull;
  const [severity, setSeverity] = useState<Severity | 'all'>('all'), [status, setStatus] = useState<'open' | 'all'>('open'), [active, setActive] = useState<string | null>(null);
  const [split, setSplit] = useState(true);
  useEffect(() => { const wide = matchMedia('(min-width: 1280px)'); const set = () => setSplit(wide.matches); set(); wide.addEventListener('change', set); return () => wide.removeEventListener('change', set); }, []);
  const shown = useMemo(() => review.findings.filter((f) => (severity === 'all' || f.severity === severity) && (status === 'all' || f.status === 'open')), [review.findings, severity, status]);
  const files = diff?.files ?? [], paths = new Set(files.map((f) => f.path));
  const { isOpen, setOpen } = useOpenFiles(files, new Set(shown.map((f) => f.path)));
  const root = useRef<HTMLDivElement>(null);
  const go = useCallback((f: Finding) => {
    setActive(f.id); setOpen(f.path, true);
    requestAnimationFrame(() => { const el = document.getElementById(`finding-${f.id}`); el?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); el?.focus({ preventScroll: true }); });
  }, [setOpen]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input,textarea,select,[role=dialog],[role=menu]')) return;
      const step = e.key === 'j' ? 1 : e.key === 'k' ? -1 : 0;
      if (!step || !shown.length) return;
      const i = shown.findIndex((f) => f.id === active);
      go(shown[(i === -1 ? (step === 1 ? 0 : shown.length - 1) : (i + step + shown.length) % shown.length)]!);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [shown, active, go]);
  const note = (f: Finding): Note => ({ key: f.id, line: f.endLine, from: f.startLine, node: <FindingCard finding={f} review={review} active={active === f.id} reload={reload} /> });
  const elsewhere = shown.filter((f) => !paths.has(f.path));
  const counts = SEVERITIES.map((s) => [s, review.findings.filter((f) => f.severity === s && (status === 'all' || f.status === 'open')).length] as const).filter(([, n]) => n);

  return (
    <div ref={root} className="px-4 pb-16 pt-5 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="text-muted"><Link href={`${base}/repositories/${review.repo.id}`} className="hover:text-ink hover:underline">{review.repo.fullName}</Link>, pull request {pull.number} by {pull.author}</p>
          <h1 className="mt-0.5 text-xl font-semibold tracking-tight">{pull.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted" aria-live="polite">
            <ReviewState status={review.status} stage={review.stage} /><span>{effortLabel(review.effort)} effort</span><span className="font-mono text-xs">{review.headSha.slice(0, 7)}</span>
            <span>{review.trigger === 'webhook' ? 'Started automatically' : `Started by ${review.requestedBy ?? 'a former member'}`} <Time at={review.createdAt} /></span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {review.history.length > 1 && <Menu trigger={<Button>All {review.history.length} reviews</Button>}>{review.history.map((h) => <MenuItem key={h.id} disabled={h.id === review.id} onSelect={() => router.push(`${base}/reviews/${h.id}`)}><ReviewState status={h.status} /><span className="text-muted">{effortLabel(h.effort)}, {h.headSha.slice(0, 7)}, <Time at={h.createdAt} /></span></MenuItem>)}</Menu>}
          <Button asChild><a href={review.githubUrl ?? pull.url} target="_blank" rel="noreferrer">View on GitHub<ExternalLink className="size-3.5" aria-hidden="true" /></a></Button>
          {running ? <Button busy={busy === 'cancel'} onClick={() => void run('cancel', async () => { await api(`/api/reviews/${review.id}/cancel`, 'POST'); await reload(); }, 'Review cancelled')}>Cancel review</Button>
            : pull.state === 'open' && <StartReview pullId={pull.id} title={pull.title} effort={review.effort} trigger={<Button variant="primary">Review again</Button>} />}
        </div>
      </header>
      {!running && pull.state === 'open' && pull.headSha !== review.headSha && <p className="mt-4 rounded-md border border-line-strong px-3 py-2">The pull request has newer commits. This review covers {review.headSha.slice(0, 7)}, and the branch is now at {pull.headSha.slice(0, 7)}.</p>}
      {review.error && <div role={review.status === 'failed' ? 'alert' : 'status'} className="mt-4 rounded-md border border-line-strong px-3 py-2.5"><p className={cn('font-medium', review.status === 'failed' && 'text-critical')}>{review.status === 'failed' ? 'The review failed' : label(review.status)}</p><p className="mt-0.5 break-words text-muted">{review.error}</p></div>}
      {(review.summary || review.calls.length > 0) && (
        <Panel className="mt-5 grid lg:grid-cols-[1fr_20rem]">
          <div className="min-w-0 p-4">{review.summary ? <Markdown>{review.summary}</Markdown> : <p className="text-muted">The summary appears when the review finishes.</p>}</div>
          <Facts review={review} />
        </Panel>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-[19rem_minmax(0,1fr)]">
        <aside aria-label="Findings" className="min-w-0 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:self-start xl:overflow-y-auto">
          <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-[0.9375rem] font-semibold">Findings</h2><Segments label="Status" value={status} onChange={setStatus} options={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} /></div>
          {counts.length > 1 && <div role="group" aria-label="Severity" className="mb-2 flex flex-wrap gap-1.5">{counts.map(([s, n]) => <button key={s} type="button" aria-pressed={severity === s} onClick={() => setSeverity(severity === s ? 'all' : s)} className={cn('flex h-7 items-center gap-1.5 rounded-md border border-line px-2 hover:border-line-strong', severity === s && 'border-accent-ink bg-raised')}><SeverityMark severity={s} /><span className="tabular-nums text-muted">{n}</span></button>)}</div>}
          {shown.length ? (
            <ol className="overflow-hidden rounded-md border border-line bg-panel">{shown.map((f) => <li key={f.id} className="border-b border-line last:border-0"><button type="button" onClick={() => go(f)} aria-current={active === f.id || undefined} className={cn('block w-full px-3 py-2.5 text-left hover:bg-raised', active === f.id && 'bg-raised')}>
              <span className="flex items-center justify-between gap-2"><SeverityMark severity={f.severity} />{f.status !== 'open' && <span className="text-xs text-muted">{label(f.status)}</span>}</span><span className="mt-1 block font-medium">{f.title}</span><span className="mt-0.5 block break-all font-mono text-[0.6875rem] text-muted">{f.path}:{f.startLine}</span></button></li>)}</ol>
          ) : <p className="rounded-md border border-dashed border-line-strong px-3 py-6 text-center text-muted">{running ? 'Findings appear here when they have been checked.' : review.findings.length ? 'No finding matches these filters.' : review.status === 'completed' ? 'No problems found in this change.' : 'This review has no findings.'}</p>}
          {shown.length > 1 && <p className="mt-2 hidden text-xs text-muted lg:block">Press <kbd className="font-mono text-ink">j</kbd> and <kbd className="font-mono text-ink">k</kbd> to step through findings.</p>}
        </aside>
        <div className="min-w-0">
          <div className="mb-2 flex min-h-8 items-center justify-between gap-2"><h2 className="text-[0.9375rem] font-semibold">{files.length ? `${plural(files.length, 'changed file')}` : 'Changes'}</h2><div className="hidden md:block"><Segments label="Diff layout" value={split ? 'split' : 'unified'} onChange={(v) => setSplit(v === 'split')} options={[{ value: 'split', label: 'Split' }, { value: 'unified', label: 'Unified' }]} /></div></div>
          {elsewhere.length > 0 && diff && <div className="mb-4 grid gap-3">{elsewhere.map((f) => <div key={f.id}><p className="mb-1.5 text-muted">{f.path}, line {f.startLine}, is not part of this change.</p><FindingCard finding={f} review={review} active={active === f.id} reload={reload} /></div>)}</div>}
          {diff ? files.length ? <div className="grid gap-3">{files.map((f) => <FileDiff key={f.path} file={f} split={split} open={isOpen(f)} onOpen={(o) => setOpen(f.path, o)} notes={shown.filter((x) => x.path === f.path).map(note)} />)}</div> : <p className="rounded-md border border-dashed border-line-strong px-4 py-10 text-center text-muted">{diff.unavailable ?? 'This pull request changes no files.'}</p>
            : diffError ? <Failed error={diffError} /> : review.startedAt ? <Loading what="the diff" rows={6} /> : <p className="rounded-md border border-dashed border-line-strong px-4 py-10 text-center text-muted">The diff appears once the review starts.</p>}
        </div>
      </div>
    </div>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => <div className="flex justify-between gap-4 py-1"><dt className="text-muted">{name}</dt><dd className="text-right tabular-nums">{children}</dd></div>;
function Facts({ review: r }: { review: Review }) {
  const ok = r.calls.filter((c) => c.ok), models = [...new Set(ok.map((c) => c.model))];
  const sum = (k: 'inputTokens' | 'outputTokens' | 'cachedTokens') => ok.reduce((a, c) => a + (c[k] ?? 0), 0);
  const reported = ok.length > 0 && ok.every((c) => c.inputTokens !== null && c.outputTokens !== null), priced = ok.filter((c) => c.estimatedCost !== null);
  const dropped = r.stats?.dropped ?? [];
  return (
    <div className="border-t border-line p-4 lg:border-l lg:border-t-0">
      <dl>
        {r.startedAt && r.finishedAt && <Fact name="Review time">{seconds((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000)}</Fact>}
        <Fact name={models.length > 1 ? 'Models' : 'Model'}>{models.join(', ') || 'None used'}</Fact>
        {ok.length > 0 && <Fact name="Tokens in and out">{reported ? `${int(sum('inputTokens'))} and ${int(sum('outputTokens'))}` : 'Not reported by the provider'}</Fact>}
        {sum('cachedTokens') > 0 && <Fact name="Read from cache">{int(sum('cachedTokens'))}</Fact>}
        {priced.length > 0 && <Fact name="Cost (estimate)">{usd(priced.reduce((a, c) => a + c.estimatedCost!, 0))}{priced.length < ok.length && ', partial'}</Fact>}
        {r.stats && <><Fact name="Files reviewed">{r.stats.filesReviewed}</Fact><Fact name="Related files read">{r.stats.contextFiles.length}</Fact><Fact name="Review passes">{r.stats.passes}</Fact></>}
      </dl>
      {r.stats && (
        <Dialog title="How this review ran" description="Times and token counts are measured. Costs are estimates from the prices set for each model." className="w-[min(46rem,calc(100vw-2rem))]" trigger={<Button size="sm" className="mt-2">{dropped.length ? `${plural(dropped.length, 'finding')} dropped, see why` : 'See each step'}</Button>}>
          {dropped.length > 0 && <><h3 className="font-semibold">Dropped before publishing</h3><ul className="mb-5 mt-1.5 grid gap-2">{dropped.map((d, i) => <li key={i} className="border-t border-line pt-2"><p>{d.title}</p><p className="break-words text-xs text-muted">{d.path}: {d.reason}</p></li>)}</ul></>}
          <h3 className="font-semibold">Model calls</h3>
          <div ref={scrollable} className="relative mt-1.5 overflow-x-auto"><table className="w-full text-left text-xs"><thead className="text-faint"><tr>{['Step', 'Model', 'In', 'Out', 'Time', 'Cost (est.)'].map((h, i) => <th key={h} scope="col" className={cn('py-1 pr-3 font-medium', i > 1 && 'text-right')}>{h}</th>)}</tr></thead>
            <tbody>{r.calls.map((c, i) => <tr key={i} className="border-t border-line"><td className="py-1.5 pr-3">{label(c.purpose)}{!c.ok && <span className="block max-w-64 break-words text-critical">{c.error}</span>}</td><td className="pr-3">{c.model}<span className="text-muted"> on {c.provider}</span></td><td className="pr-3 text-right tabular-nums">{c.inputTokens === null ? '?' : int(c.inputTokens)}</td><td className="pr-3 text-right tabular-nums">{c.outputTokens === null ? '?' : int(c.outputTokens)}</td><td className="whitespace-nowrap pr-3 text-right tabular-nums">{seconds(c.durationMs / 1000)}</td><td className="text-right tabular-nums">{c.estimatedCost === null ? 'No price' : usd(c.estimatedCost)}</td></tr>)}</tbody></table></div>
          {r.stats.contextFiles.length > 0 && <><h3 className="mt-5 font-semibold">Related files read</h3><p className="mt-1.5 break-all font-mono text-xs leading-5 text-muted">{r.stats.contextFiles.join(', ')}</p></>}
          {r.stats.filesSkipped.length > 0 && <><h3 className="mt-5 font-semibold">Files skipped</h3><p className="mt-1.5 break-all font-mono text-xs leading-5 text-muted">{r.stats.filesSkipped.join(', ')}</p></>}
          {r.stats.notes.length > 0 && <><h3 className="mt-5 font-semibold">Notes</h3><ul className="mt-1.5 list-disc pl-4 text-muted">{r.stats.notes.map((n) => <li key={n}>{n}</li>)}</ul></>}
        </Dialog>
      )}
    </div>
  );
}

function FindingCard({ finding: f, review, active, reload }: { finding: Finding; review: Review; active: boolean; reload: () => Promise<unknown> }) {
  const { busy, run } = useAction(), [detail, setDetail] = useState(false);
  const decide = (status: Finding['status'], done: string, note?: string) => run(status, async () => { await api(`/api/findings/${f.id}`, 'PATCH', { status, ...(note ? { note } : {}) }); await reload(); }, done);
  return (
    <article id={`finding-${f.id}`} tabIndex={-1} aria-label={f.title} className={cn('scroll-mt-24 rounded-md border border-line-strong bg-panel text-ui', active && 'border-accent-ink')}>
      <div className="p-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted"><SeverityMark severity={f.severity} /><span>{label(f.category)}</span><span>{SOURCE[f.source]}{f.source === 'ai' && `, ${Math.round(f.confidence * 100)}% confident`}</span>{f.repeated && <Badge>Also in an earlier review</Badge>}{f.status !== 'open' && <Badge>{label(f.status)}{f.statusNote && `: ${f.statusNote}`}</Badge>}</div>
        <h4 className="mt-1.5 text-sm font-semibold">{f.title}</h4>
        <div className="mt-1 text-muted"><Markdown small>{f.description}</Markdown></div>
        {detail && <div className="mt-3 grid animate-land gap-3 border-t border-line pt-3">
          <div><p className="font-medium">Why this is a problem</p><div className="mt-1 text-muted"><Markdown small>{f.explanation}</Markdown></div></div>
          <div><p className="mb-1.5 font-medium">Evidence in the code</p><Code code={f.evidence} lang={f.path} /></div>
          {f.verification && <div><p className="font-medium">Second check</p><p className="mt-1 text-muted">{f.verification}</p></div>}
        </div>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setDetail(!detail)} aria-expanded={detail}>{detail ? 'Hide evidence' : 'Show evidence'}</Button>
          {!f.fix && f.status === 'open' && <Button size="sm" busy={busy === 'fix'} onClick={() => void run('fix', async () => { await api<Fix>(`/api/findings/${f.id}/fix`, 'POST'); await reload(); })}>{f.suggestion === null ? 'Write a fix' : 'Review the fix'}</Button>}
          {f.status === 'open' ? <><Button size="sm" variant="ghost" busy={busy === 'resolved'} onClick={() => void decide('resolved', 'Marked as resolved')}>Mark resolved</Button><Dismiss onDismiss={(note) => decide('dismissed', 'Finding dismissed', note)} /></> : <Button size="sm" variant="ghost" busy={busy === 'open'} onClick={() => void decide('open', 'Finding reopened')}>Reopen</Button>}
        </div>
      </div>
      {f.fix && <div className="border-t border-line p-3"><FixCard fix={f.fix} canSuggest={review.pull.state === 'open'} onChange={reload} /></div>}
    </article>
  );
}
function Dismiss({ onDismiss }: { onDismiss: (note: string) => Promise<boolean> }) {
  const [note, setNote] = useState('');
  return <Confirm danger={false} title="Dismiss this finding?" action="Dismiss finding" trigger={<Button size="sm" variant="ghost">Dismiss</Button>} onConfirm={() => onDismiss(note)}><p>Patch will not raise it again on this pull request.</p><Field label="Reason (optional)" hint="Your team sees it next to the finding.">{(p) => <Textarea {...p} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="text-ink" />}</Field></Confirm>;
}
