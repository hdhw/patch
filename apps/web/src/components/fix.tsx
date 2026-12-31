'use client';
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { api, useAction } from '@/lib/api';
import { blockDiff } from '@/lib/diff';
import type { Fix } from '@/lib/types';
import { Change } from './code';
import { Button, Confirm, Panel, Textarea } from './ui';

/** Nothing here reaches GitHub until a person presses one of the two buttons for the version they see. */
export function FixCard({ fix, canSuggest, onChange }: { fix: Fix; canSuggest: boolean; onChange: () => unknown }) {
  const [draft, setDraft] = useState<string | null>(null), { busy, run } = useAction();
  const open = fix.status === 'proposed' || fix.status === 'failed';
  const apply = (mode: 'suggestion' | 'branch') => run(mode, async () => {
    try { await api(`/api/fixes/${fix.id}/apply`, 'POST', { mode, version: fix.version }); } finally { await onChange(); }
  }, mode === 'suggestion' ? 'Suggestion posted' : 'Fix pull request opened');
  return (
    <Panel className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2"><span className="min-w-0 break-all font-mono text-xs">{fix.path}:{fix.startLine}</span><span className="text-xs text-muted">{open ? draft === null ? 'Suggested change' : 'Editing' : fix.status === 'applied' ? fix.mode === 'branch' ? 'Fix pull request opened' : 'Suggestion posted' : fix.status === 'rejected' ? 'Rejected' : 'Applying'}</span></div>
      {draft === null ? <Change path={fix.path} lines={blockDiff(fix.original, fix.replacement, fix.startLine)} /> : (
        <div className="p-3"><label htmlFor={`fix-${fix.id}`} className="mb-1.5 block text-xs text-muted">Replacement for lines {fix.startLine} to {fix.endLine}</label><Textarea id={`fix-${fix.id}`} value={draft} spellCheck={false} onChange={(e) => setDraft(e.target.value)} rows={Math.min(20, draft.split('\n').length + 1)} className="font-mono text-xs leading-5" /></div>
      )}
      {fix.explanation && <p className="border-t border-line px-3 py-2 text-muted">{fix.explanation}</p>}
      {fix.error && <p role="alert" className="border-t border-line px-3 py-2 text-critical">{fix.error}</p>}
      {(open || fix.resultUrl) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
          {fix.resultUrl && <Button asChild size="sm"><a href={fix.resultUrl} target="_blank" rel="noreferrer">View on GitHub<ExternalLink className="size-3" aria-hidden="true" /></a></Button>}
          {open && (draft !== null ? (
            <>
              <Button size="sm" variant="primary" busy={busy === 'save'} disabled={draft === fix.replacement} onClick={() => void run('save', async () => { await api(`/api/fixes/${fix.id}`, 'PATCH', { replacement: draft, version: fix.version }); await onChange(); setDraft(null); }, 'Change saved')}>Save change</Button>
              <Button size="sm" onClick={() => setDraft(null)}>Discard edit</Button>
            </>
          ) : (
            <>
              {canSuggest && <Button size="sm" variant="primary" busy={busy === 'suggestion'} disabled={!!busy} onClick={() => void apply('suggestion')}>Post as suggestion</Button>}
              <Confirm danger={false} action="Open fix pull request" title="Open a pull request with this fix?" onConfirm={() => apply('branch')} trigger={<Button size="sm" variant={canSuggest ? 'secondary' : 'primary'} disabled={!!busy}>Open fix pull request</Button>}>
                <p>Patch creates a new branch, commits this change to {fix.path}, and opens a pull request. It never merges, and it never pushes to an existing branch.</p>
              </Confirm>
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setDraft(fix.replacement)}>Edit</Button>
              <Button size="sm" variant="ghost" busy={busy === 'reject'} disabled={!!busy} onClick={() => void run('reject', async () => { await api(`/api/fixes/${fix.id}/reject`, 'POST'); await onChange(); }, 'Fix rejected')}>Reject</Button>
            </>
          ))}
        </div>
      )}
    </Panel>
  );
}
