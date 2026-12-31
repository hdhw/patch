'use client';
import { useState } from 'react';
import { cn } from '@/lib/cn';

// Each line here mirrors a branch in packages/engine/src/webhooks.ts.
const EVENTS: { name: string; sends: string; does: string[]; github: string }[] = [
  { name: 'A pull request opens', sends: 'pull_request, opened', does: ['Reads .patch.yml from the base branch', 'Queues a review at your effort level', 'Posts one review with a summary and inline comments'], github: 'A single review from Patch, so you get one notification and not one per comment.' },
  { name: 'You push another commit', sends: 'pull_request, synchronize', does: ['Stops the review of the older commit', 'Reviews the new commit', 'Compares findings with the ones already posted'], github: 'Only new findings are posted. The summary counts the earlier ones that still apply.' },
  { name: 'A draft opens', sends: 'pull_request, opened', does: ['Records the pull request', 'Waits until it is marked ready, unless you turned on draft reviews'], github: 'Nothing, until you mark it ready for review.' },
  { name: 'A pull request closes or merges', sends: 'pull_request, closed', does: ['Cancels a review that is still running', 'Keeps the finished ones in the history'], github: 'Nothing. Patch does not merge, approve or block.' },
  { name: 'The default branch moves', sends: 'push', does: ['Reads the files that changed', 'Updates symbols, imports and search for those files'], github: 'Nothing. The next review uses the updated index.' },
  { name: 'You remove a repository', sends: 'installation_repositories, removed', does: ['Deletes its index, reviews, findings, fixes and chats'], github: 'Comments that were already posted stay on GitHub.' },
];
export function Events() {
  const [i, setI] = useState(0), e = EVENTS[i]!;
  return (
    <div className="grid overflow-hidden rounded-lg border border-line md:grid-cols-[17rem_minmax(0,1fr)]">
      <fieldset className="border-line max-md:border-b md:border-r"><legend className="sr-only">Something happens on GitHub</legend>{EVENTS.map((x, k) => (
        <label key={x.name} className={cn('tap flex items-center border-b border-line px-4 py-2.5 text-sm last:border-0 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-accent-ink', k === i ? 'bg-raised font-medium' : 'text-muted hover:text-ink')}><input type="radio" name="event" className="sr-only" checked={k === i} onChange={() => setI(k)} />{x.name}</label>))}</fieldset>
      <div aria-live="polite" className="grid content-start gap-5 bg-panel p-5 sm:p-6">
        <div><p className="text-muted">GitHub sends</p><p className="mt-0.5 font-mono text-xs">{e.sends}</p></div>
        <div><p className="text-muted">Patch</p><ul className="mt-1 grid gap-1 text-[0.9375rem] leading-6">{e.does.map((d) => <li key={d}>{d}</li>)}</ul></div>
        <div><p className="text-muted">You see on the pull request</p><p className="mt-0.5 max-w-xl text-[0.9375rem] leading-6">{e.github}</p></div>
      </div>
    </div>
  );
}
