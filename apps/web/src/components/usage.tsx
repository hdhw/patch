'use client';
import { int, seconds, usd } from '@/lib/format';
import type { ModelUsage } from '@/lib/types';
import { DailyBars } from './chart';
import { Cell, Segments, Table } from './ui';

export const DaysPick = ({ days, onChange }: { days: string; onChange: (d: string) => void }) => <Segments label="Period" value={days} onChange={onChange} options={['7', '30', '90'].map((d) => ({ value: d, label: `${d} days` }))} />;
export const TokenChart = ({ days }: { days: { day: string; input: number; output: number }[] }) => days.some((d) => d.input || d.output)
  ? <DailyBars rows={days} unit="tokens" caption="Tokens per day" series={[{ key: 'input', label: 'Input', color: 'var(--chart-1)' }, { key: 'output', label: 'Output', color: 'var(--chart-2)' }]} />
  : <p className="text-muted">No model was called in this period.</p>;
/** A total that leaves calls out says how many. */
export const Cost = ({ cost, unpriced }: { cost: number | null; unpriced: number }) => <>{cost === null ? <span className="text-muted">No price set</span> : usd(cost)}{cost !== null && unpriced > 0 && <span className="block text-xs text-muted">without {int(unpriced)} unpriced {unpriced === 1 ? 'call' : 'calls'}</span>}</>;
export const ModelTable = ({ rows }: { rows: ModelUsage[] }) => rows.length ? (
  <Table head={['Model', { label: 'Calls', right: true }, { label: 'Failed', right: true }, { label: 'Input tokens', right: true }, { label: 'Output tokens', right: true }, { label: 'Median time', right: true }, { label: 'Cost (estimate)', right: true }]}>
    {rows.map((m) => <tr key={m.provider + m.model}><Cell><span className="font-medium">{m.model}</span><span className="block text-xs text-muted">{m.provider}</span></Cell><Cell right>{int(m.calls)}</Cell><Cell right className={m.failed ? 'text-critical' : ''}>{int(m.failed)}</Cell><Cell right>{int(m.input)}</Cell><Cell right>{int(m.output)}</Cell><Cell right>{seconds(m.medianMs / 1000)}</Cell><Cell right><Cost cost={m.cost} unpriced={m.unpriced} /></Cell></tr>)}
  </Table>
) : <p className="text-muted">No model was called in this period.</p>;
