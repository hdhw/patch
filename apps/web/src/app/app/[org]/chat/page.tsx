'use client';
import { type ChatEvent, type ChatSource } from '@patch/core/shared';
import { ArrowUp, Plus, Square, Trash2 } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { FixCard } from '@/components/fix';
import { RepoPick } from '@/components/filters';
import { Markdown } from '@/components/markdown';
import { useOrg } from '@/components/session';
import { live } from '@/components/status';
import { Button, Confirm, Empty, Failed, Loading, State, Time } from '@/components/ui';
import { api, check, useAction, useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useFilters } from '@/lib/filters';
import type { Conversation, Fix, Repo, RepoRow } from '@/lib/types';

const IDEAS = ['How is this repository organized?', 'Where is user input validated?', 'Which functions have no error handling?', 'Suggest a fix for the most serious open finding.'];
export default function ChatPage() {
  const org = useOrg(), f = useFilters({ repo: '', chat: '' }), repos = useApi<RepoRow[]>(`${org.api}/repos`);
  const ready = repos.data?.filter((r) => r.enabled) ?? [], repo = ready.find((r) => r.id === f.values.repo) ?? ready[0];
  return <State {...repos} what="repositories">{() => (repo ? <Chat key={repo.id} repo={repo} chat={f.values.chat} open={(chat) => f.set({ repo: repo.id, chat })} pick={ready.length > 1 && <RepoPick value={repo.id} all="" onChange={(id) => f.set({ repo: id, chat: '' })} />} /> : <div className="p-8"><Empty title="No repository is connected" action={<Button asChild variant="primary"><a href={`${org.base}/repositories`}>Choose repositories</a></Button>}>Chat answers from the code Patch has indexed.</Empty></div>)}</State>;
}

function Chat({ repo, chat, open, pick }: { repo: RepoRow; chat: string; open: (id: string) => void; pick: React.ReactNode }) {
  const list = useApi<{ id: string; title: string; updatedAt: string }[]>(`/api/repos/${repo.id}/conversations`), { run } = useAction();
  const current = useApi<Conversation>(chat ? `/api/conversations/${chat}` : null, { keepPreviousData: false, revalidateOnFocus: false }), { data: info } = useApi<Repo>(`/api/repos/${repo.id}`);
  const d = current.data;
  const [text, setText] = useState(''), [turn, setTurn] = useState<{ from: string; done?: string; question: string; answer: string; sources: ChatSource[] } | null>(null), [error, setError] = useState<string | null>(null);
  // The streamed answer stays on screen until the saved conversation has loaded in its place.
  const pending = turn && (chat === turn.from || chat === turn.done) && !(turn.done === chat && d) ? turn : null, busy = !!turn && !turn.done;
  const stop = useRef<AbortController | null>(null), end = useRef<HTMLDivElement>(null);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [current.data?.messages.length, pending?.question, pending?.answer.length]);
  const url = (path: string, a: number, b: number) => `${info?.url}/blob/${info?.indexedSha ?? info?.defaultBranch}/${path}#L${a}-L${b}`;

  async function send(question: string) {
    if (!question.trim() || busy) return;
    setError(null); setText(''); setTurn({ from: chat, question, answer: '', sources: [] });
    const abort = (stop.current = new AbortController());
    let id = chat;
    try {
      id ||= (await api<{ id: string }>(`/api/repos/${repo.id}/conversations`, 'POST', { title: question.slice(0, 80) })).id;
      const res = await fetch(`/api/conversations/${id}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: question }), signal: abort.signal });
      await check(res);
      let buffer = '';
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const events = (buffer += value).split('\n\n');
        buffer = events.pop()!;
        for (const e of events) {
          if (!e.startsWith('data: ')) continue;
          const event = JSON.parse(e.slice(6)) as ChatEvent;
          if (event.type === 'sources') setTurn((p) => p && { ...p, sources: event.sources });
          if (event.type === 'delta') setTurn((p) => p && { ...p, answer: p.answer + event.text });
          if (event.type === 'error') throw new Error(event.message);
        }
      }
    } catch (e) {
      if (!abort.signal.aborted) { setError((e as Error).message); setText(question); }
    }
    if (id && id !== chat) open(id);
    else if (id) await current.mutate();
    setTurn((p) => (id && p ? { ...p, done: id } : null));
    void list.mutate();
  }
  const empty = !d?.messages.length && !pending;
  return (
    <div className="flex min-h-0 flex-1 max-lg:flex-col lg:h-dvh lg:max-h-dvh">
      <aside aria-label="Conversations" className="flex shrink-0 flex-col gap-2 border-line p-3 max-lg:border-b lg:w-64 lg:border-r">
        <h1 className="px-1 text-[0.9375rem] font-semibold">AI chat</h1>{pick}
        <Button onClick={() => { stop.current?.abort(); setTurn(null); open(''); }}><Plus className="size-3.5" aria-hidden="true" />New conversation</Button>
        <div className="min-h-0 overflow-y-auto max-lg:max-h-36"><State {...list} what="conversations" rows={3}>{(rows) => (rows.length ? <ul>{rows.map((c) => <li key={c.id} className={cn('group flex items-center rounded-md hover:bg-raised', c.id === chat && 'bg-raised')}><button type="button" onClick={() => open(c.id)} aria-current={c.id === chat || undefined} className="min-w-0 flex-1 px-2 py-1.5 text-left"><span className="block truncate">{c.title}</span><span className="text-xs text-muted"><Time at={c.updatedAt} /></span></button>
          <Confirm title="Delete this conversation?" action="Delete conversation" onConfirm={() => run('delete', async () => { await api(`/api/conversations/${c.id}`, 'DELETE'); if (c.id === chat) open(''); await list.mutate(); }, 'Conversation deleted')} trigger={<Button variant="ghost" size="icon" aria-label={`Delete ${c.title}`} className="focus-visible:opacity-100 lg:opacity-0 lg:group-hover:opacity-100"><Trash2 className="size-3.5" aria-hidden="true" /></Button>}><p>Its messages and the fixes proposed in it are removed. Fixes you already applied on GitHub stay.</p></Confirm></li>)}</ul> : <p className="px-2 py-3 text-xs text-muted">Conversations are private to you.</p>)}</State></div>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8"><div className="mx-auto max-w-3xl">
          {chat && !d && !pending && (current.error ? <Failed error={current.error} retry={() => void current.mutate()} /> : <Loading what="the conversation" />)}
          {empty && !(chat && !d) && <div className="pt-[8vh]"><h2 className="text-xl font-semibold tracking-tight">Ask about {repo.fullName}</h2><p className="mt-1 max-w-lg text-muted">Answers come from the indexed code and name the lines they rely on. Patch can propose a change, and nothing reaches GitHub until you approve it.</p>
            {repo.indexStatus !== 'ready' && <p className="mt-3 text-medium">{live(repo.indexStatus) ? 'Indexing is still running, so answers may miss files.' : 'This repository has no index yet. Start one from its settings.'}</p>}
            <ul className="mt-6 grid gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-2">{IDEAS.map((q) => <li key={q}><button type="button" onClick={() => void send(q)} className="h-full w-full bg-panel px-3 py-3 text-left hover:bg-raised">{q}</button></li>)}</ul></div>}
          <ol className="grid gap-7">
            {d?.messages.map((m) => <li key={m.id}>{m.role === 'user' ? <Question text={m.content} /> : <Answer text={m.content} sources={m.sources} fixes={d.fixes} url={url} onFix={() => current.mutate()} model={m.model} />}</li>)}
            {pending && !(d?.messages.at(-1)?.content === pending.question) && <li><Question text={pending.question} /></li>}
            {pending && <li>{pending.answer ? <Answer text={pending.answer} sources={pending.sources} fixes={[]} url={url} onFix={() => undefined} /> : <p role="status" className="animate-wait text-muted">{pending.sources.length ? `Reading ${pending.sources.length} places in the code` : 'Searching the code'}</p>}</li>}
          </ol>
          {error && <p role="alert" className="mt-5 rounded-md border border-line-strong px-3 py-2 text-critical">{error}</p>}
          <div ref={end} className="h-4" />
        </div></div>
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); void send(text); }} className="border-t border-line px-4 py-3 sm:px-8"><div className="mx-auto flex max-w-3xl items-end gap-2">
          <textarea aria-label="Your question" placeholder={`Ask about ${repo.fullName}`} value={text} maxLength={8000} rows={Math.min(8, text.split('\n').length)} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } }} className="min-h-10 flex-1 resize-none rounded-md border border-line-strong bg-panel px-3 py-2.5 text-sm placeholder:text-faint" />
          {busy ? <Button size="icon" className="size-10" aria-label="Stop the answer" onClick={() => stop.current?.abort()}><Square className="size-3.5" aria-hidden="true" /></Button> : <Button type="submit" variant="primary" size="icon" className="size-10" aria-label="Send question" disabled={!text.trim()}><ArrowUp className="size-4" aria-hidden="true" /></Button>}
        </div></form>
      </div>
    </div>
  );
}
const Question = ({ text }: { text: string }) => <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-lg bg-raised px-3.5 py-2 text-sm">{text}</p>;
function Answer({ text, sources, fixes, url, onFix, model }: { text: string; sources: ChatSource[]; fixes: Fix[]; url: (p: string, a: number, b: number) => string; onFix: () => unknown; model?: string | null }) {
  const parts = text.split(/\[\[fix:([\w-]+)\]\]/);
  return (
    <div className="grid gap-3">
      {parts.map((p, i) => { if (i % 2 === 0) return p.trim() && <Markdown key={i} fileUrl={url}>{p}</Markdown>; const fix = fixes.find((f) => f.id === p); return fix && <FixCard key={p} fix={fix} canSuggest={false} onChange={onFix} />; })}
      {sources.length > 0 && <details className="text-xs text-muted"><summary className="tap w-fit hover:text-ink">Read {sources.length} places in the code{model && `, answered by ${model}`}</summary><ul className="mt-1.5 grid gap-1">{sources.map((s) => <li key={s.path + s.startLine}><a href={url(s.path, s.startLine, s.endLine)} target="_blank" rel="noreferrer" className="break-all font-mono text-[0.6875rem] text-accent-ink hover:underline">{s.path}:{s.startLine}-{s.endLine}</a>{s.symbol && ` ${s.symbol}`}</li>)}</ul></details>}
    </div>
  );
}
