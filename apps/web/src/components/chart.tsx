'use client';
import { type KeyboardEvent, useState } from 'react';
import { cn } from '@/lib/cn';
import { compact, day as dayName, int } from '@/lib/format';
import { Button } from './ui';

export interface Series { key: string; label: string; color: string }
/** Round steps of 1, 2 or 5, so the axis reads in whole numbers. */
export function ticks(max: number) {
  if (max <= 0) return [0, 1];
  const rough = max / 3, power = 10 ** Math.floor(Math.log10(rough)), step = Math.max(1, [1, 2, 5, 10].find((m) => m * power >= rough)! * power);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

/** Stacked daily columns. The title of the section around it is the question it answers. */
export function DailyBars<T extends { day: string }>({ rows, series, unit, caption }: { rows: T[]; series: Series[]; unit: string; caption: string }) {
  const [at, setAt] = useState<number | null>(null), [table, setTable] = useState(false);
  const value = (r: T, k: string) => Number((r as Record<string, unknown>)[k] ?? 0);
  const total = (r: T) => series.reduce((a, s) => a + value(r, s.key), 0);
  const scale = ticks(Math.max(...rows.map(total))), top = scale.at(-1)!;
  const row = at === null ? null : rows[at]!;
  const move = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (step) { e.preventDefault(); setAt((i) => Math.min(rows.length - 1, Math.max(0, i === null ? rows.length - 1 : i + step))); }
    if (e.key === 'Escape') setAt(null);
  };
  return (
    <figure>
      <div className="mb-3 flex min-h-7 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">{series.length > 1 && series.map((s) => <span key={s.key} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[2px]" style={{ background: s.color }} />{s.label}</span>)}</div>
        <Button size="sm" variant="ghost" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</Button>
      </div>
      {table ? (
        <div className="max-h-56 overflow-auto rounded-md border border-line"><table className="w-full text-xs"><caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 bg-panel text-faint"><tr><th scope="col" className="px-3 py-1.5 text-left font-medium">Day</th>{series.map((s) => <th key={s.key} scope="col" className="px-3 py-1.5 text-right font-medium">{s.label}</th>)}</tr></thead>
          <tbody>{rows.toReversed().map((r) => <tr key={r.day} className="border-t border-line"><td className="px-3 py-1">{dayName(r.day)}</td>{series.map((s) => <td key={s.key} className="px-3 py-1 text-right tabular-nums">{int(value(r, s.key))}</td>)}</tr>)}</tbody></table></div>
      ) : (
        <div className="relative">
          <div className="relative ml-10 h-44 outline-offset-4" tabIndex={0} role="group" aria-label={`${caption}. Use the arrow keys to read each day.`} onKeyDown={move} onBlur={() => setAt(null)} onPointerLeave={() => setAt(null)}>
            {scale.map((t) => <div key={t} className={cn('absolute inset-x-0 border-t', t === 0 ? 'border-line-strong' : 'border-line')} style={{ bottom: `${(t / top) * 100}%` }}><span className="absolute -left-10 -top-2 w-8 text-right text-[0.6875rem] leading-4 tabular-nums text-faint">{compact(t)}</span></div>)}
            <div className="absolute inset-0 flex">
              {rows.map((r, i) => (
                <div key={r.day} className={cn('flex h-full flex-1 flex-col-reverse items-center gap-[2px]', at === i && 'bg-raised')} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)}>
                  {series.map((s) => value(r, s.key) > 0 && <div key={s.key} className="w-[62%] max-w-6 last:rounded-t-[4px]" style={{ height: `max(2px, ${(value(r, s.key) / top) * 100}%)`, background: s.color }} />)}
                </div>
              ))}
            </div>
            {row && (
              <div role="status" className={cn('pointer-events-none absolute top-0 z-10 w-max rounded-md border border-line-strong bg-panel px-2.5 py-1.5 text-xs shadow-[0_4px_12px_rgb(0_0_0/0.3)]', at! > rows.length / 2 ? '-translate-x-full' : 'translate-x-2')} style={{ left: `${((at! + (at! > rows.length / 2 ? 0 : 1)) / rows.length) * 100}%` }}>
                <p className="mb-0.5 font-medium">{dayName(row.day)}</p>
                {series.map((s) => <p key={s.key} className="flex items-center gap-1.5 text-muted"><span className="size-2 rounded-[2px]" style={{ background: s.color }} />{s.label}<span className="ml-auto pl-3 tabular-nums text-ink">{int(value(row, s.key))}{unit && ` ${unit}`}</span></p>)}
              </div>
            )}
          </div>
          <div className="ml-10 mt-1.5 flex justify-between text-[0.6875rem] text-faint"><span>{dayName(rows[0]!.day)}</span><span>{dayName(rows[Math.floor(rows.length / 2)]!.day)}</span><span>{dayName(rows.at(-1)!.day)}</span></div>
        </div>
      )}
    </figure>
  );
}
/** A share of a limit. Turns to a warning color and says so in words. */
export const Meter = ({ used, limit, label }: { used: number; limit: number; label: string }) => (
  <div>
    <div className="flex items-baseline justify-between gap-4"><span className="text-muted">{label}</span><span className="tabular-nums"><span className="font-medium">{int(used)}</span> of {int(limit)}</span></div>
    <div role="meter" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit} className="mt-1.5 h-1.5 overflow-hidden rounded-[3px] bg-raised"><div className={cn('h-full', used >= limit ? 'bg-critical' : used >= limit * 0.8 ? 'bg-medium' : 'bg-[var(--chart-1)]')} style={{ width: `${Math.min(100, (used / limit) * 100)}%` }} /></div>
    {used >= limit * 0.8 && <p className={cn('mt-1.5 text-xs', used >= limit ? 'text-critical' : 'text-medium')}>{used >= limit ? 'The limit is reached. New reviews start again next month or on a larger plan.' : 'Close to the monthly limit.'}</p>}
  </div>
);
/** Horizontal bars with the value at the tip. */
export const Bars = ({ rows, format = int }: { rows: { label: string; value: number }[]; format?: (n: number) => string }) => {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return <ul className="grid gap-2">{rows.map((r) => <li key={r.label} className="grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-3"><span className="truncate text-muted" title={r.label}>{r.label}</span><span className="flex items-center gap-2"><span className="h-2.5 min-w-[2px] rounded-r-[3px] bg-[var(--chart-1)]" style={{ width: `${(r.value / max) * 80}%` }} /><span className="tabular-nums">{format(r.value)}</span></span></li>)}</ul>;
};
