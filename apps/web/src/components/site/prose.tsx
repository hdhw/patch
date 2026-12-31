import Link from 'next/link';
import type { ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { slug } from '@/lib/slug';
import { Code } from '../code';
import { ScrollTable } from '../ui';

const text = (n: ReactNode): string => (typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : typeof n === 'object' && n && 'props' in n ? text((n.props as { children?: ReactNode }).children) : '');
/** For our own pages. Model output uses the stricter Markdown component. */
export const Prose = ({ children }: { children: string }) => (
  <div className="prose-patch text-[0.9375rem]">
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
      h2: ({ children: c }) => <h2 id={slug(text(c))}>{c}</h2>,
      // The guides link to each other by file name, so the links also work on GitHub.
      a: ({ href: to = '', children: c }) => { const href = to.replace(/^([\w-]+)\.md$/, '/docs/$1'); return href.startsWith('/') ? <Link href={href}>{c}</Link> : <a href={href} rel="noreferrer">{c}</a>; },
      table: ({ children: c }) => <ScrollTable>{c}</ScrollTable>,
      pre: ({ children: c }) => { const p = (c as { props?: { className?: string; children?: string } }).props; return <Code code={String(p?.children ?? '').trimEnd()} lang={/language-(\w+)/.exec(p?.className ?? '')?.[1] ?? ''} />; },
    }}>{children}</ReactMarkdown>
  </div>
);
