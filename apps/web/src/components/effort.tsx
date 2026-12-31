'use client';
import { EFFORT, EFFORTS, type Effort, PLANS } from '@patch/core/shared';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { api, useAction } from '@/lib/api';
import { useOrg } from './session';
import { Button, Dialog } from './ui';

export function EffortChoice({ value, onChange, name }: { value: Effort; onChange: (e: Effort) => void; name: string }) {
  const { plan } = useOrg(), allowed = PLANS[plan].efforts;
  return (
    <fieldset className="grid gap-px overflow-hidden rounded-md border border-line bg-line"><legend className="sr-only">Review effort</legend>
      {EFFORTS.map((e) => (
        <label key={e} className="tap flex cursor-pointer items-start gap-3 bg-panel px-3 py-2.5 has-checked:bg-accent-wash has-disabled:cursor-not-allowed has-disabled:opacity-60 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-accent-ink">
          <input type="radio" name={name} value={e} checked={value === e} disabled={!allowed.includes(e)} onChange={() => onChange(e)} className="mt-0.5 size-4 accent-[var(--accent)]" />
          <span><span className="font-medium">{EFFORT[e].label}</span>{!allowed.includes(e) && <span className="ml-2 text-xs text-muted">Needs the Team plan</span>}<span className="mt-0.5 block text-xs text-muted">{EFFORT[e].summary}</span></span>
        </label>
      ))}
    </fieldset>
  );
}
export function StartReview({ pullId, title, effort: initial = 'standard', trigger }: { pullId: string; title: string; effort?: Effort; trigger: ReactNode }) {
  const org = useOrg(), router = useRouter(), { busy, run } = useAction();
  const [open, setOpen] = useState(false), [effort, setEffort] = useState<Effort>(PLANS[org.plan].efforts.includes(initial) ? initial : 'standard');
  return (
    <Dialog open={open} onOpenChange={setOpen} trigger={trigger} title="Start a review" description={title}>
      <EffortChoice name={`effort-${pullId}`} value={effort} onChange={setEffort} />
      <div className="mt-4 flex items-center justify-between gap-4"><p className="text-xs text-muted">Patch comments on the pull request when it finishes. This uses one review from the monthly quota.</p>
        <Button variant="primary" busy={!!busy} onClick={() => void run('start', async () => { const r = await api<{ id: string }>(`/api/pulls/${pullId}/reviews`, 'POST', { effort }); setOpen(false); router.push(`${org.base}/reviews/${r.id}`); })}>Start review</Button>
      </div>
    </Dialog>
  );
}
