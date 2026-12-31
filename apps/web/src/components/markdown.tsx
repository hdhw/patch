'use client';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '@/lib/cn';
import { Code } from './code';
import { ScrollTable } from './ui';

const REF = /^([\w@./-]+\.\w+):(\d+)(?:-(\d+))?$/;
/** Model output is untrusted: raw HTML is never rendered, images are dropped so they cannot call home, and links open without a referrer. */
export function Markdown({ children, small, fileUrl }: { children: string; small?: boolean; fileUrl?: (path: string, start: number, end: number) => string }) {
  return (
    <div className={cn('prose-patch min-w-0 break-words', small && 'text-ui leading-5')}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={['img']} components={{
        a: ({ href, children: c }) => <a href={href} target="_blank" rel="noreferrer nofollow">{c}</a>,
        table: ({ children: c }) => <ScrollTable>{c}</ScrollTable>,
        pre: ({ children: c }) => { const p = (c as { props?: { className?: string; children?: string } } | undefined)?.props; return <Code code={String(p?.children ?? '').replace(/\n$/, '')} lang={/language-(\w+)/.exec(p?.className ?? '')?.[1] ?? ''} />; },
        code: ({ children: c }) => { const m = fileUrl && REF.exec(String(c)); return m ? <a href={fileUrl(m[1]!, Number(m[2]), Number(m[3] ?? m[2]))} target="_blank" rel="noreferrer"><code>{c}</code></a> : <code>{c}</code>; },
      }}>{children}</ReactMarkdown>
    </div>
  );
}
