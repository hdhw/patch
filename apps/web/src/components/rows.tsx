'use client';
import Link from 'next/link';
import { seconds } from '@/lib/format';
import type { ReviewRow } from '@/lib/types';
import { useOrg } from './session';
import { effortLabel, ReviewState, SeverityMark } from './status';
import { Cell, Table, Time } from './ui';

export function ReviewTable({ rows }: { rows: ReviewRow[] }) {
  const { base } = useOrg();
  return (
    <Table head={['Pull request', 'Result', 'Findings', 'Effort', { label: 'Time', right: true }, { label: 'Started', right: true }]}>
      {rows.map((r) => (
        <tr key={r.id} className="hover:bg-raised">
          <Cell className="min-w-64"><Link href={`${base}/reviews/${r.id}`} className="font-medium hover:underline">{r.title}</Link><span className="mt-0.5 block text-xs text-muted">{r.repo} #{r.number} by {r.author}</span></Cell>
          <Cell><ReviewState status={r.status} stage={r.stage} />{r.error && r.status !== 'completed' && <span className="mt-0.5 line-clamp-1 max-w-64 text-xs text-muted" title={r.error}>{r.error}</span>}</Cell>
          <Cell>{r.status === 'completed' ? r.findings ? <span className="inline-flex items-center gap-2 tabular-nums">{r.findings}{r.critical > 0 && <span className="inline-flex items-center gap-1 text-xs text-muted"><SeverityMark severity="high" text={false} />{r.critical} high or critical</span>}</span> : <span className="text-muted">None</span> : null}</Cell>
          <Cell>{effortLabel(r.effort)}</Cell>
          <Cell right>{r.startedAt && r.finishedAt && seconds((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000)}</Cell>
          <Cell right className="text-muted"><Time at={r.createdAt} /></Cell>
        </tr>
      ))}
    </Table>
  );
}
