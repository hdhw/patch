import { EFFORT, EFFORTS } from '@patch/core/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Prose } from '@/components/site/prose';
import { cn } from '@/lib/cn';
import { DOCS, docHref, readContent } from '@/lib/docs';
import { int } from '@/lib/format';
import { slug } from '@/lib/slug';

type Props = { params: Promise<{ slug?: string[] }> };
export const dynamicParams = false;
export const generateStaticParams = () => DOCS.map(([s]) => ({ slug: s === 'index' ? [] : [s] }));
const find = async (p: Props['params']) => { const s = (await p).slug ?? ['index']; return s.length === 1 ? DOCS.findIndex(([d]) => d === s[0]) : -1; };
export async function generateMetadata({ params }: Props): Promise<Metadata> { const d = DOCS[await find(params)]; return d ? { title: d[1] } : {}; }

/** Written from the code that runs, so the page cannot drift from it. */
const effortTable = () => [
  `| Level | ${EFFORTS.map((e) => EFFORT[e].label).join(' | ')} |`, '|---|---|---|---|---|',
  ...([
    ['Related files', (e) => (e.related.maxFiles ? `Up to ${e.related.maxFiles}` : 'None')], ['Callers and similar code', (e) => (e.related.importers ? 'Yes' : 'No')], ['Model passes', (e) => String(e.reviewers.length)], ['Context for each pass', (e) => `${int(e.contextBudget)} tokens`],
    ['Semgrep', (e) => (e.semgrep === false ? 'No' : e.semgrep === 'changed' ? 'Changed files' : 'Changed and related files')], ['Dependency advisories', (e) => (e.dependencies ? 'Yes' : 'No')], ['Verification pass', (e) => (e.verify ? 'Yes' : 'No')], ['Lowest confidence', (e) => `${Math.round(e.minConfidence * 100)}%`],
  ] as [string, (e: (typeof EFFORT)['max']) => string][]).map(([n, f]) => `| ${n} | ${EFFORTS.map((e) => f(EFFORT[e])).join(' | ')} |`),
].join('\n');

export default async function DocsPage({ params }: Props) {
  const i = await find(params), d = DOCS[i];
  if (!d) notFound();
  const body = (await readContent(`docs/${d[0]}.md`)).replace('<!-- EFFORT_TABLE -->', effortTable()), next = DOCS[i + 1];
  const sections = [...body.matchAll(/^## (.+)$/gm)].map((m) => m[1]!);
  const menu = <ul className="grid gap-0.5">{DOCS.map(([s, t]) => <li key={s}><Link href={docHref(s)} aria-current={s === d[0] ? 'page' : undefined} className={cn('tap flex items-center rounded-md px-2.5 py-1.5 text-sm', s === d[0] ? 'bg-raised font-medium' : 'text-muted hover:text-ink')}>{t}</Link></li>)}</ul>;
  return (
    <div className="mx-auto grid max-w-6xl gap-x-12 px-4 py-8 sm:px-6 lg:grid-cols-[13rem_minmax(0,1fr)_12rem] lg:py-12">
      <nav aria-label="Documentation" className="max-lg:hidden"><div className="sticky top-22">{menu}</div></nav>
      <details className="mb-8 rounded-md border border-line lg:hidden"><summary className="tap flex items-center px-3 py-2 font-medium">Documentation: {d[1]}</summary><nav aria-label="Documentation pages" className="border-t border-line p-2">{menu}</nav></details>
      <article className="min-w-0 max-w-3xl"><h1 className="mb-5 text-3xl font-semibold tracking-tight">{d[1]}</h1><Prose>{body}</Prose>{next && <p className="mt-12 border-t border-line pt-5"><span className="text-muted">Next: </span><Link href={docHref(next[0])} className="text-accent-ink hover:underline">{next[1]}</Link></p>}</article>
      {sections.length > 1 && <nav aria-label="On this page" className="max-lg:hidden"><div className="sticky top-22"><p className="font-medium">On this page</p><ul className="mt-2 grid gap-1.5">{sections.map((s) => <li key={s}><a href={`#${slug(s)}`} className="text-muted hover:text-ink">{s}</a></li>)}</ul></div></nav>}
    </div>
  );
}
