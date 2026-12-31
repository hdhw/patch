import { EFFORT, type Effort, type ReviewStatus, type Severity } from '@patch/core/shared';
import { Ban, Check, CircleAlert, Clock, LoaderCircle, SkipForward } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { IndexStatus } from '@/lib/types';

const color: Record<Severity, string> = { critical: 'text-critical', high: 'text-high', medium: 'text-medium', low: 'text-low', info: 'text-info' };
const bars: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
/** Filled bars say the severity without color. */
export const SeverityMark = ({ severity, text = true }: { severity: Severity; text?: boolean }) => (
  <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium', color[severity])}>
    <svg viewBox="0 0 14 10" className="h-2.5 w-3.5" aria-hidden="true">{[0, 1, 2, 3].map((i) => <rect key={i} x={i * 3.7} y={7 - i * 2.2} width="2.6" height={3 + i * 2.2} fill="currentColor" opacity={i < bars[severity] ? 1 : 0.28} />)}</svg>
    <span className={text ? undefined : 'sr-only'}>{severity.charAt(0).toUpperCase() + severity.slice(1)}</span>
  </span>
);

const REVIEW: Record<ReviewStatus, [string, typeof Check, string]> = {
  queued: ['Queued', Clock, 'text-muted'], running: ['Reviewing', LoaderCircle, 'text-accent-ink'], completed: ['Reviewed', Check, 'text-ok'], failed: ['Failed', CircleAlert, 'text-critical'],
  cancelled: ['Cancelled', Ban, 'text-muted'], superseded: ['Replaced by a newer commit', SkipForward, 'text-muted'], skipped: ['Skipped', SkipForward, 'text-muted'],
};
export const STAGES: Record<string, string> = {
  fetch: 'Reading the changed files', context: 'Finding related code', static: 'Running static analysis', analyze: 'Reviewing the change', validate: 'Checking findings against the source',
  reconcile: 'Merging duplicate findings', verify: 'Trying to refute each finding', publish: 'Posting to GitHub',
};
const Line = ({ icon: Icon, className, spin, children }: { icon: typeof Check; className: string; spin?: boolean; children: ReactNode }) => (
  <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap', className)}><Icon className={cn('size-3.5 shrink-0', spin && 'animate-spin')} aria-hidden="true" />{children}</span>
);
export const ReviewState = ({ status, stage }: { status: ReviewStatus; stage?: string | null }) => { const [text, icon, c] = REVIEW[status]; return <Line icon={icon} className={c} spin={status === 'running'}>{status === 'running' && stage ? STAGES[stage] ?? text : text}</Line>; };
const INDEX: Record<IndexStatus, [string, typeof Check, string]> = { none: ['Not indexed', Ban, 'text-muted'], queued: ['Index queued', Clock, 'text-muted'], running: ['Indexing', LoaderCircle, 'text-accent-ink'], ready: ['Indexed', Check, 'text-ok'], failed: ['Index failed', CircleAlert, 'text-critical'] };
export const IndexState = ({ status }: { status: IndexStatus }) => { const [text, icon, c] = INDEX[status]; return <Line icon={icon} className={c} spin={status === 'running'}>{text}</Line>; };
export const effortLabel = (e: Effort) => EFFORT[e].label;
export const live = (s: string | null | undefined) => s === 'queued' || s === 'running';
