'use client';
import { EFFORT, EFFORTS, type Effort } from '@patch/core/shared';
import { Check, LoaderCircle } from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import type { Line } from '@/lib/diff';
import { plural } from '@/lib/format';
import { langOf, useTokens } from '@/lib/highlight';
import { sign, tone, Tokens } from '../code';
import { SeverityMark, STAGES } from '../status';
import { Button } from '../ui';
import { type DemoFinding, FILES, FINDINGS } from './demo-data';

const stagesOf = (e: Effort) => Object.keys(STAGES).filter((s) => (s === 'context' ? EFFORT[e].related.imports : s === 'verify' ? EFFORT[e].verify : s === 'reconcile' ? EFFORT[e].reconcile : true));
const at = (e: Effort) => EFFORTS.indexOf(e);

export function Demo() {
  const [effort, setEffort] = useState<Effort>('deep'), [step, setStep] = useState(-1), [applied, setApplied] = useState<string[]>([]);
  const stages = stagesOf(effort), done = step >= stages.length, running = step >= 0 && !done;
  const found = FINDINGS.filter((f) => at(f.from) <= at(effort)), read = [...new Set(found.flatMap((f) => f.read ?? []))];
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (!running) return; const t = setTimeout(() => setStep(step + 1), stages[step] === 'analyze' ? 900 : 420); return () => clearTimeout(t); }, [step, running]);
  const choose = (e: Effort) => { setEffort(e); setApplied([]); setStep(-1); };
  return (
    <MotionConfig reducedMotion="user">
      <div className="overflow-hidden rounded-lg border border-line-strong bg-panel">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line px-4 py-3">
          <p className="mr-auto min-w-0"><span className="font-medium">Apply customer discounts at checkout</span><span className="block text-xs text-muted">An example pull request: 2 files</span></p>
          <fieldset className="flex rounded-md border border-line-strong p-0.5"><legend className="sr-only">Review effort</legend>{EFFORTS.map((e) => (
            <label key={e} className={cn('tap flex items-center rounded-sm px-2.5 py-1 has-focus-visible:outline-2 has-focus-visible:outline-accent-ink', e === effort ? 'bg-raised font-medium' : 'text-muted hover:text-ink')}><input type="radio" name="demo-effort" className="sr-only" checked={e === effort} onChange={() => choose(e)} />{EFFORT[e].label}</label>))}</fieldset>
          <Button variant="primary" disabled={running} onClick={() => { setApplied([]); setStep(0); }}>{done ? 'Run again' : 'Review this change'}</Button>
        </div>
        <div className="grid lg:grid-cols-[15rem_minmax(0,1fr)]">
          <div className="border-line p-4 max-lg:border-b lg:border-r">
            <ol className="grid gap-1.5">{stages.map((s, i) => (
              <li key={s} className={cn('flex items-center gap-2', i < step ? 'text-ink' : i === step ? 'text-accent-ink' : 'text-faint')}>{i < step ? <Check className="size-3.5 shrink-0 text-ok" aria-hidden="true" /> : i === step ? <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden="true" /> : <span className="size-3.5 shrink-0" />}{STAGES[s]}</li>))}</ol>
            <dl className="mt-4 grid gap-2 border-t border-line pt-4 text-xs">
              <div><dt className="text-muted">Model passes</dt><dd>{EFFORT[effort].reviewers.length}{EFFORT[effort].verify ? ', then one to refute them' : ''}</dd></div>
              <div><dt className="text-muted">Read outside the change</dt><dd className="font-mono text-[0.6875rem]">{read.length ? read.map((r) => <span key={r} className="block">{r}</span>) : <span className="font-sans text-xs">Nothing</span>}</dd></div>
            </dl>
            <p ref={result} role="status" className="mt-4 min-h-10 text-xs text-muted">{done ? `${plural(found.length, 'finding')} at ${EFFORT[effort].label}.${effort === 'max' ? '' : ` ${EFFORT[EFFORTS[at(effort) + 1]!].label} finds one more.`}` : running ? 'Review running' : ''}</p>
          </div>
          <div className="min-w-0">{FILES.map((f) => <File key={f.path} path={f.path} lines={f.lines} findings={done ? found.filter((x) => x.path === f.path) : []} applied={applied} onApply={(id) => setApplied([...applied, id])} onUndo={(id) => setApplied(applied.filter((a) => a !== id))} />)}</div>
        </div>
      </div>
    </MotionConfig>
  );
}

function File({ path, lines, findings, applied, onApply, onUndo }: { path: string; lines: Line[]; findings: DemoFinding[]; applied: string[]; onApply: (id: string) => void; onUndo: (id: string) => void }) {
  const rows = lines.flatMap((l): { line: Line; finding?: DemoFinding; fixed?: boolean }[] => {
    const finding = l.new === null ? undefined : findings.find((f) => f.line === l.new);
    if (!finding?.fix || !applied.includes(finding.id)) return [{ line: l, ...(finding ? { finding } : {}) }];
    return finding.fix.map((text, i) => ({ line: { ...l, text }, fixed: true, ...(i === finding.fix!.length - 1 ? { finding } : {}) }));
  });
  const tokens = useTokens(rows.map((r) => r.line.text).join('\n'), langOf(path));
  return (
    <section aria-label={path} className="border-line not-last:border-b">
      <p className="border-b border-line bg-raised px-4 py-1.5 font-mono text-xs text-muted">{path}</p>
      <div className="py-1.5 font-mono text-xs leading-5">{rows.map(({ line: l, finding, fixed }, i) => (
        <div key={i}>
          <div className={cn('flex pr-3', tone[l.kind], fixed && 'bg-add-strong')}><span aria-hidden="true" className="w-9 shrink-0 select-none pr-2 text-right text-muted">{l.new ?? l.old}</span><span className="w-4 shrink-0 select-none text-muted">{sign[l.kind]}</span><code className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]"><Tokens line={tokens?.[i]} text={l.text} /></code></div>
          <AnimatePresence initial>{finding && (
            <motion.div key={finding.id} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} transition={{ duration: 0.22, ease: 'easeOut' }} className="overflow-hidden font-sans">
              <div className="my-1.5 ml-3 mr-3 rounded-md border border-line-strong bg-bg p-3 sm:ml-13">
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><SeverityMark severity={finding.severity} /><span className="text-ui font-medium">{finding.title}</span></p>
                <p className="mt-1 max-w-2xl text-ui text-muted">{finding.body}</p>
                {finding.fix && <div className="mt-2.5">{applied.includes(finding.id) ? <Button size="sm" onClick={() => onUndo(finding.id)}>Undo fix</Button> : <Button size="sm" onClick={() => onApply(finding.id)}>Apply suggested fix</Button>}</div>}
              </div>
            </motion.div>)}</AnimatePresence>
        </div>))}</div>
    </section>
  );
}
