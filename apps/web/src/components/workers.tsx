'use client';
import { Cell, Table, Time } from './ui';

export interface Worker { id: string; host: string; pid: number; startedAt: string; concurrency: number; memoryMb: number }
export const WorkerTable = ({ rows }: { rows: Worker[] }) => rows.length
  ? <Table head={['Host', { label: 'Process', right: true }, { label: 'Reviews at once', right: true }, { label: 'Memory', right: true }, { label: 'Started', right: true }]}>{rows.map((w) => <tr key={w.id}><Cell className="font-mono text-xs">{w.host}</Cell><Cell right>{w.pid}</Cell><Cell right>{w.concurrency}</Cell><Cell right>{w.memoryMb} MB</Cell><Cell right className="text-muted"><Time at={w.startedAt} /></Cell></tr>)}</Table>
  : <p role="alert" className="rounded-md border border-line-strong px-4 py-4 text-critical">No worker has reported in the last 90 seconds. Check the worker container.</p>;
