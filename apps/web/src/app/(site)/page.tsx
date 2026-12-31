import { EFFORT, EFFORTS } from '@patch/core/shared';
import { Check, Minus } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Code } from '@/components/code';
import { Mark } from '@/components/logo';
import { Demo } from '@/components/site/demo';
import { Events } from '@/components/site/events';
import { button } from '@/lib/button';
import { cn } from '@/lib/cn';
import { LANGUAGES, PROVIDERS } from '@/lib/facts';
import { int } from '@/lib/format';

const Wrap = ({ className, ...p }: React.ComponentProps<'section'>) => <section {...p} className={cn('mx-auto max-w-6xl px-4 sm:px-6', className)} />;
const H2 = ({ children, lead }: { children: ReactNode; lead?: ReactNode }) => <><h2 className="max-w-2xl text-2xl font-semibold tracking-tight sm:text-[1.75rem] sm:leading-9">{children}</h2>{lead && <p className="mt-3 max-w-2xl text-[0.9375rem] leading-6 text-muted">{lead}</p>}</>;
const Row = ({ kind, children }: { kind: 'add' | 'del'; children: ReactNode }) => (
  <div className={kind === 'add' ? 'bg-add' : 'bg-del'}><div className="mx-auto flex max-w-6xl items-baseline gap-3 px-4 py-2 sm:gap-6 sm:px-6 sm:py-3"><span aria-hidden="true" className="w-5 shrink-0 select-none text-center font-mono text-2xl text-muted sm:text-4xl">{kind === 'add' ? '+' : '-'}</span>{children}</div></div>
);
const YML = `version: 1
review:
  effort: deep
  min_severity: medium
exclude:
  - "generated/**"
instructions: |
  Money is stored in cents, as integers.
  Every query in src/db must filter by tenant.`;

export default function Home() {
  return (
    <>
      {/* The hero is a diff, because that is where the product lives. */}
      <section className="border-b border-line pb-14 pt-12 sm:pb-20 sm:pt-20">
        <Row kind="del"><p aria-hidden="true" className="text-[2.1rem] font-semibold leading-tight tracking-[-0.035em] text-muted sm:text-7xl">Ship code.</p></Row>
        <Row kind="add"><h1 className="text-[2.1rem] font-semibold leading-tight tracking-[-0.035em] sm:text-7xl">Ship better code.</h1></Row>
        <div className="mx-auto max-w-6xl px-4 sm:px-6"><div className="mt-5 max-w-2xl rounded-lg border border-line-strong bg-panel p-5 sm:ml-11 sm:p-6">
          <p className="flex items-center gap-2 font-medium"><Mark className="size-4" />Patch</p>
          <p className="mt-2.5 text-[1.0625rem] leading-7">Patch reviews your pull requests on GitHub. It reads the code around the change, checks every finding against the source, and comments on the lines that matter.</p>
          <div className="mt-5 flex flex-wrap gap-2.5"><Link href="/app" className={button({ variant: 'primary', size: 'lg' })}>Connect a repository</Link><a href="#demo" className={button({ size: 'lg' })}>Try the example review</a></div>
        </div></div>
      </section>

      <Wrap id="demo" className="scroll-mt-14 py-16 sm:py-24">
        <H2 lead="Each effort level reads more of the repository than the one before. Pick one, run it, and see what it catches in the same change.">The bug is often in a file you did not change</H2>
        <div className="mt-8"><Demo /></div>
        <p className="mt-3 text-muted">This example is scripted. The stages are the real ones, but no model runs here and the pace is not a measurement.</p>
      </Wrap>

      <div className="border-y border-line bg-panel"><Wrap className="grid gap-10 py-16 sm:py-20 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
        <div><H2 lead="A reviewer that is wrong half the time gets ignored. So a finding has to prove itself before you see it, and Patch stores the reason for each one it drops.">Most of the work is throwing findings away</H2>
          <div className="mt-7 rounded-md border border-line bg-bg p-4"><p className="text-muted line-through">SQL injection in the user search</p><p className="mt-1.5">Dropped: quotes code that is not in the file</p><p className="mt-1.5 text-muted">You can open the dropped list on any review. This one is an example.</p></div></div>
        <dl className="grid content-start">{[
          ['The quote must exist', 'A finding quotes the code it is about. If that text is not in the file at the reviewed commit, it is gone.'],
          ['It must be about your change', 'Findings on lines the pull request did not touch are dropped.'],
          ['A fix must still parse', 'A suggestion that breaks the syntax of the file is removed.'],
          ['A second pass argues against it', 'At Deep and Max, another model call tries to refute each finding. What it refutes is dropped.'],
          ['It is said once', 'Duplicates are merged, and a finding from an earlier review is not posted again.'],
        ].map(([t, d]) => <div key={t} className="border-b border-line py-3.5 first:pt-0 last:border-0"><dt className="text-[0.9375rem] font-medium">{t}</dt><dd className="mt-0.5 text-[0.9375rem] leading-6 text-muted">{d}</dd></div>)}</dl>
      </Wrap></div>

      <Wrap className="py-16 sm:py-24">
        <H2 lead="Set a default for each repository, and pick another level when you start a review by hand. After a review you see the time it took, the tokens the provider counted and the models that ran.">Four levels that do different work</H2>
        <Levels />
      </Wrap>

      <Wrap className="pb-16 sm:pb-24">
        <H2 lead="Patch is a GitHub App. You choose the repositories, and there is nothing to add to your build.">What happens when</H2>
        <div className="mt-8"><Events /></div>
      </Wrap>

      <div className="border-y border-line bg-panel"><Wrap className="grid gap-12 py-16 sm:py-24 lg:grid-cols-2 lg:gap-16">
        <div><H2 lead="Put a .patch.yml in the repository, and the rules are reviewed like the rest of your code. Patch reads it from the base branch, so a pull request cannot loosen its own review.">Tell it what it cannot guess</H2><div className="mt-7"><Code code={YML} lang="yaml" className="bg-bg" /></div><p className="mt-3"><Link href="/docs/configuration" className="text-accent-ink hover:underline">Every option in .patch.yml</Link></p></div>
        <div className="grid content-start gap-7">{[
          ['Fixes you approve', 'Edit a suggested change, then post it as a GitHub suggestion or open a pull request from a new branch. Patch has no way to merge.', '/docs/fixes', 'How fixes work'],
          ['Questions about the code', 'Ask how something works and get an answer that names the files and lines it read.', '/docs/chat', 'What chat can do'],
          ['Checks that need no model', 'Semgrep rules, a syntax check, a secret scan and known vulnerabilities in the dependencies you change.', '/docs/reviews', 'What runs in a review'],
          ['Your own model and key', 'Patch runs on the AI provider you connect, and your code goes only there. The key is encrypted, and it is not shown again.', '/docs/providers', 'Set up a provider'],
        ].map(([t, d, href, link]) => <div key={t}><h3 className="text-[1.0625rem] font-semibold">{t}</h3><p className="mt-1 text-[0.9375rem] leading-6 text-muted">{d}</p><Link href={href!} className="tap mt-1 inline-flex items-center text-accent-ink hover:underline">{link}</Link></div>)}</div>
      </Wrap></div>

      <Wrap className="grid gap-12 py-16 sm:py-24 md:grid-cols-2 lg:gap-16">
        <div><h2 className="text-xl font-semibold tracking-tight">Languages</h2><p className="mt-4 font-medium">Structure, imports and syntax errors</p><p className="mt-1 text-[0.9375rem] leading-7 text-muted">{LANGUAGES.full.join(', ')}</p><p className="mt-4 font-medium">Structure and search</p><p className="mt-1 text-[0.9375rem] leading-7 text-muted">{LANGUAGES.structure.join(', ')}</p><p className="mt-4 max-w-md text-muted">Other text files are still reviewed as part of a change, without the structure.</p></div>
        <div><h2 className="text-xl font-semibold tracking-tight">Model providers</h2><dl className="mt-4 grid gap-2.5">{PROVIDERS.map(([n, d]) => <div key={n} className="grid gap-x-4 sm:grid-cols-[10rem_1fr]"><dt className="font-medium">{n}</dt><dd className="text-muted">{d}</dd></div>)}</dl></div>
      </Wrap>

      <div className="border-t border-line"><Wrap className="flex flex-wrap items-center justify-between gap-6 py-12"><h2 className="text-xl font-semibold tracking-tight">See what it says about your next pull request.</h2><Link href="/app" className={button({ variant: 'primary', size: 'lg' })}>Connect a repository</Link></Wrap></div>
    </>
  );
}

function Levels() {
  const yes = (v: boolean) => (v ? <><Check className="size-4 text-ok" aria-hidden="true" /><span className="sr-only">Yes</span></> : <><Minus className="size-4 text-faint" aria-hidden="true" /><span className="sr-only">No</span></>);
  const rows: [string, (e: (typeof EFFORT)['max']) => ReactNode][] = [
    ['Reads beyond the change', (e) => (e.related.semantic ? `Imports, callers and similar code, up to ${e.related.maxFiles} files` : e.related.imports ? `Imported files, up to ${e.related.maxFiles}` : 'No')],
    ['Model passes', (e) => e.reviewers.length], ['Context for each pass', (e) => `${int(e.contextBudget)} tokens`],
    ['Syntax check and secret scan', () => yes(true)], ['Semgrep and dependency advisories', (e) => yes(!!e.semgrep)], ['Refutes its own findings', (e) => yes(e.verify)],
    ['Drops findings below', (e) => `${Math.round(e.minConfidence * 100)}% confidence`],
  ];
  return (
    <div tabIndex={0} role="region" aria-label="Comparison of effort levels" className="relative mt-8 overflow-x-auto"><table className="w-full min-w-[46rem] table-fixed text-left text-[0.9375rem]"><thead><tr className="border-b border-line-strong"><th scope="col" className="w-[24%] py-3 pr-4 font-normal text-muted">Level</th>{EFFORTS.map((e) => <th key={e} scope="col" className="py-3 pr-4 align-top font-semibold">{EFFORT[e].label}</th>)}</tr></thead>
      <tbody>{rows.map(([name, cell]) => <tr key={name} className="border-b border-line"><th scope="row" className="py-3 pr-4 align-top font-normal text-muted">{name}</th>{EFFORTS.map((e) => <td key={e} className="py-3 pr-4 align-top">{cell(EFFORT[e])}</td>)}</tr>)}</tbody></table></div>
  );
}
