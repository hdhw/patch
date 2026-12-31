'use client';
import type { CSSProperties } from 'react';
import { cn } from '@/lib/cn';
import type { Line } from '@/lib/diff';
import { langOf, type Token, useTokens } from '@/lib/highlight';

export const Tokens = ({ line, text }: { line: Token[] | undefined; text: string }) => (line ? line.map((t, i) => <span key={i} className="shiki-token" style={t.htmlStyle as CSSProperties}>{t.content}</span>) : text || ' ');
export const tone = { add: 'bg-add', del: 'bg-del', same: '' } as const;
export const sign = { add: '+', del: '-', same: ' ' } as const;

export function Code({ code, lang, start, className }: { code: string; lang: string; start?: number; className?: string }) {
  const tokens = useTokens(code, langOf(lang));
  return (
    <pre tabIndex={0} className={cn('overflow-x-auto rounded-md border border-line bg-panel py-2.5 font-mono text-xs leading-5', className)}>
      <code className="block w-max min-w-full">{code.split('\n').map((text, i) => <span key={i} className="block px-3">{start !== undefined && <span aria-hidden="true" className="mr-3 inline-block w-8 select-none text-right text-faint">{start + i}</span>}<Tokens line={tokens?.[i]} text={text} /></span>)}</code>
    </pre>
  );
}
/** A short change in one column. */
export function Change({ lines, path }: { lines: Line[]; path: string }) {
  const tokens = useTokens(lines.map((l) => l.text).join('\n'), langOf(path));
  return (
    <pre tabIndex={0} className="overflow-x-auto py-1.5 font-mono text-xs leading-5">
      <code className="block w-max min-w-full">{lines.map((l, i) => <span key={i} className={cn('block pr-3', tone[l.kind])}><span aria-hidden="true" className="inline-block w-10 select-none pr-2 text-right text-muted">{l.new ?? l.old}</span><span className="select-none pr-2 text-muted">{sign[l.kind]}</span><Tokens line={tokens?.[i]} text={l.text} /></span>)}</code>
    </pre>
  );
}
