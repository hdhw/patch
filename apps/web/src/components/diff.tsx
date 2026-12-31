'use client';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import { cn } from '@/lib/cn';
import { type Hunk, type Line, pair, parsePatch } from '@/lib/diff';
import { langOf, type Token, useTokens } from '@/lib/highlight';
import type { DiffFile } from '@/lib/types';
import { scrollable } from './ui';
import { sign, Tokens, tone } from './code';

/** Content attached below a line of the new file. */
export interface Note { key: string; line: number; from: number; node: ReactNode }

const STATUS: Record<string, string> = { added: 'Added', removed: 'Deleted', renamed: 'Renamed' };
export function FileDiff({ file, notes, split, open, onOpen }: { file: DiffFile; notes: Note[]; split: boolean; open: boolean; onOpen: (o: boolean) => void }) {
  const hunks = useMemo(() => (file.patch ? parsePatch(file.patch) : []), [file.patch]);
  const shown = new Set(hunks.flatMap((h) => h.lines.map((l) => l.new)));
  const inside = notes.filter((n) => shown.has(n.line)), outside = notes.filter((n) => !shown.has(n.line));
  return (
    <section aria-label={file.path} className="rounded-md border border-line bg-panel">
      <h3 className="sticky top-12 z-10 rounded-t-md border-b border-line bg-panel lg:top-0">
        <button type="button" aria-expanded={open} onClick={() => onOpen(!open)} className="flex min-h-9 w-full items-center gap-2 rounded-t-md px-3 text-left hover:bg-raised">
          {open ? <ChevronDown className="size-3.5 shrink-0 text-faint" aria-hidden="true" /> : <ChevronRight className="size-3.5 shrink-0 text-faint" aria-hidden="true" />}
          <span className="min-w-0 break-all py-1.5 font-mono text-xs">{file.previousPath && <span className="text-muted">{file.previousPath} to </span>}{file.path}</span>
          {STATUS[file.status] && <span className="text-xs text-muted">{STATUS[file.status]}</span>}
          <span className="ml-auto flex shrink-0 gap-2 text-xs tabular-nums"><span className="text-ok">+{file.additions}</span><span className="text-critical">-{file.deletions}</span></span>
        </button>
      </h3>
      {open && (
        <>
          {outside.map((n) => <div key={n.key} className="border-b border-line p-3"><p className="mb-2 text-xs text-muted">Line {n.line} is outside the changed lines.</p>{n.node}</div>)}
          {file.patch ? hunks.map((h, i) => <HunkView key={i} hunk={h} path={file.path} split={split} notes={inside} />) : <p className="px-3 py-6 text-center text-muted">GitHub does not provide a diff for this file. It is binary or too large.</p>}
        </>
      )}
    </section>
  );
}

function HunkView({ hunk, path, split, notes }: { hunk: Hunk; path: string; split: boolean; notes: Note[] }) {
  const lang = langOf(path);
  const old = hunk.lines.filter((l) => l.kind !== 'add'), now = hunk.lines.filter((l) => l.kind !== 'del');
  const oldTokens = useTokens(old.map((l) => l.text).join('\n'), lang), newTokens = useTokens(now.map((l) => l.text).join('\n'), lang);
  const tokens = new Map<Line, Token[] | undefined>([...old.map((l, i) => [l, oldTokens?.[i]] as const), ...now.map((l, i) => [l, newTokens?.[i]] as const)]);
  const first = hunk.lines[0];
  const marked = (l: Line | null) => l?.new != null && notes.some((n) => l.new! >= n.from && l.new! <= n.line);
  const noteRow = (l: Line | null, span: number) => notes.filter((n) => l?.new === n.line).map((n) => <tr key={n.key}><td colSpan={span} className="border-y border-line bg-bg p-2 sm:p-3"><div className="sticky left-2 max-w-[min(48rem,calc(100vw-3.5rem))] font-sans">{n.node}</div></td></tr>);
  const number = (l: Line | null, n: number | null) => <td className={cn('w-11 min-w-11 select-none border-r border-line px-2 text-right align-top text-[0.6875rem] tabular-nums text-muted', l && tone[l.kind], marked(l) && 'bg-accent text-white')}>{n}</td>;
  const code = (l: Line | null, className?: string) => l
    ? <td className={cn('align-top', tone[l.kind], className)}><span className="flex"><span className="w-5 shrink-0 select-none text-center text-muted">{sign[l.kind]}<span className="sr-only">{l.kind === 'add' ? 'added' : l.kind === 'del' ? 'removed' : ''}</span></span><span className={cn('min-w-0 pr-3', split ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre')}><Tokens line={tokens.get(l)} text={l.text} /></span></span></td>
    : <td className={cn('bg-raised/50', className)} />;
  return (
    <div ref={scrollable} className={cn(!split && 'overflow-x-auto')}>
      <table className={cn('w-full border-collapse font-mono text-xs leading-5', split && 'table-fixed')}>
        <caption className="sr-only">{`Changes from line ${first?.new ?? first?.old ?? 1}`}</caption>
        {split && <colgroup><col className="w-11" /><col /><col className="w-11" /><col /></colgroup>}
        <tbody>
          <tr className="bg-raised text-muted"><td colSpan={split ? 4 : 3} className="border-y border-line px-3 py-0.5 text-[0.6875rem]">Line {first?.new ?? first?.old}{hunk.header && <span className="ml-3">{hunk.header}</span>}</td></tr>
          {split
            ? pair(hunk.lines).map(([a, b], i) => <Fragment key={i}><tr>{number(a, a?.old ?? null)}{code(a, 'border-r border-line')}{number(b, b?.new ?? null)}{code(b)}</tr>{noteRow(b, 4)}</Fragment>)
            : hunk.lines.map((l, i) => <Fragment key={i}><tr>{number(l.kind === 'del' ? l : { ...l, new: null }, l.old)}{number(l, l.new)}{code(l)}</tr>{noteRow(l, 3)}</Fragment>)}
        </tbody>
      </table>
    </div>
  );
}
/** Large files start closed, unless something was found in them. */
export function useOpenFiles(files: DiffFile[], needed: Set<string>) {
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  return {
    isOpen: (f: DiffFile) => changed[f.path] ?? (needed.has(f.path) || f.additions + f.deletions <= 400),
    setOpen: (path: string, open: boolean) => setChanged((c) => ({ ...c, [path]: open })),
  };
}
