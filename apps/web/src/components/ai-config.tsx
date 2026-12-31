'use client';
import { EFFORT, PROVIDER_KINDS, type ProviderKind, ROUTE_PURPOSES, type RoutePurpose, EFFORTS } from '@patch/core/shared';
import { type FormEvent, useState } from 'react';
import { api, useAction, useApi } from '@/lib/api';
import { int, plural } from '@/lib/format';
import type { AiConfig as Config, AiModel, AiProvider } from '@/lib/types';
import { Badge, Button, Cell, Confirm, Dialog, Empty, Field, Input, Panel, Section, Select, State, Table, Toggle, scrollable } from './ui';

const KIND: Record<ProviderKind, string> = { openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Google Gemini', ollama: 'Ollama', custom: 'OpenAI-compatible' };
const purposeName = (p: RoutePurpose) => (p === 'chat' ? 'Chat and fixes' : p === 'embedding' ? 'Semantic search' : `${EFFORT[p].label} reviews`);
const num = (v: FormDataEntryValue | null) => (v === null || String(v).trim() === '' ? null : Number(v));

/** Providers, models and routing. `prefix` picks the organization or the platform, and the API checks the role for each. */
export function AiConfig({ prefix, platform }: { prefix: string; platform?: boolean }) {
  const state = useApi<Config>(`${prefix}/ai`), reload = () => state.mutate();
  return (
    <State {...state} what="AI providers">{(d) => (
      <>
        {d.effective?.some((e) => e.source !== 'none') && <Section title="In use now" hint={d.providers.length ? 'A purpose without a route below uses your first model of the right kind.' : 'This organization uses the models of this server. Add a provider to use your own key instead.'}>
          <Table head={['Purpose', 'Models, in order', 'Provided by']}>{d.effective.map((e) => <tr key={e.purpose}><Cell>{purposeName(e.purpose)}</Cell><Cell className="font-mono text-xs">{e.models.join(', then ') || <span className="font-sans text-ui text-muted">{e.purpose === 'embedding' ? 'None. Search uses names and text.' : 'None. This cannot run yet.'}</span>}</Cell><Cell className="text-muted">{e.source === 'none' ? '' : e.source === 'organization' ? 'Your organization' : 'This server'}</Cell></tr>)}</Table>
        </Section>}
        <Section title="Providers" hint="Keys are encrypted when they are stored and are never shown again." actions={<ProviderForm prefix={prefix} platform={platform} onDone={reload} trigger={<Button variant="primary">Add provider</Button>} />}>
          {d.providers.length ? <div className="grid gap-4">{d.providers.map((p) => <Provider key={p.id} p={p} prefix={prefix} platform={platform} reload={reload} />)}</div> : <Empty title="No provider added">{platform ? 'Add a provider, then its models, then a route. Organizations can use them only while sharing is on.' : 'Reviews and chat need a provider and a chat model. Your key is used only for this organization, and the provider bills you directly.'}</Empty>}
        </Section>
        {d.providers.length > 0 && <Section title="Routing" hint="The first model is tried first. The others take over when it fails or is rate limited.">
          <div className="grid gap-px overflow-hidden rounded-md border border-line bg-line">{ROUTE_PURPOSES.map((p) => <RouteRow key={`${p}-${JSON.stringify(d.routes.find((r) => r.purpose === p))}`} purpose={p} config={d} prefix={prefix} platform={platform} reload={reload} />)}</div>
        </Section>}
      </>
    )}</State>
  );
}

function ProviderForm({ prefix, platform, provider: p, onDone, trigger }: { prefix: string; platform?: boolean | undefined; provider?: AiProvider; onDone: () => unknown; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false), [kind, setKind] = useState<ProviderKind>(p?.kind ?? 'openai'), [lan, setLan] = useState(p?.allowPrivateNetwork ?? false), { busy, run } = useAction();
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget), text = (k: string) => String(f.get(k) ?? '').trim() || undefined;
    const body = { name: text('name'), baseUrl: text('baseUrl'), apiKey: text('apiKey'), maxConcurrency: Number(f.get('maxConcurrency')), ...(platform ? { allowPrivateNetwork: lan } : {}) };
    if (await run('save', async () => { await (p ? api(`${prefix}/providers/${p.id}`, 'PATCH', body) : api(`${prefix}/providers`, 'POST', { ...body, kind })); await onDone(); }, p ? 'Provider saved' : 'Provider added')) setOpen(false);
  };
  const needsUrl = kind === 'custom' || kind === 'ollama';
  return (
    <Dialog open={open} onOpenChange={setOpen} trigger={trigger} title={p ? `Edit ${p.name}` : 'Add a provider'}>
      <form onSubmit={(e) => void submit(e)} className="grid gap-4">
        {!p && <Field label="Type">{(x) => <Select {...x} value={kind} onChange={(e) => setKind(e.target.value as ProviderKind)}>{PROVIDER_KINDS.filter((k) => platform || k !== 'ollama').map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</Select>}</Field>}
        <Field label="Name">{(x) => <Input {...x} key={kind} name="name" required maxLength={60} defaultValue={p?.name ?? KIND[kind]} />}</Field>
        <Field label={needsUrl ? 'Base URL' : 'Base URL (optional)'} hint={platform ? 'Leave out only for the default address of the provider.' : 'Must use https. Private network addresses are not allowed.'}>{(x) => <Input {...x} name="baseUrl" type="url" required={kind === 'custom'} defaultValue={p?.baseUrl} placeholder={kind === 'ollama' ? 'http://ollama:11434' : kind === 'custom' ? 'https://models.example.com/v1' : 'Provider default'} />}</Field>
        <Field label="API key" hint={p?.hasKey ? `A key ending in ${p.keyHint} is stored. Leave empty to keep it.` : kind === 'ollama' ? 'Ollama usually needs none.' : undefined}>{(x) => <Input {...x} name="apiKey" type="password" autoComplete="off" required={!p && !needsUrl} />}</Field>
        <Field label="Requests at the same time" hint="Patch waits instead of sending more than this.">{(x) => <Input {...x} name="maxConcurrency" type="number" min={1} max={200} required defaultValue={p?.maxConcurrency ?? 8} className="w-28" />}</Field>
        {platform && <Toggle label="Allow private network addresses" hint="Needed for a model on this server or your own network. Leave it off for public providers." checked={lan} onCheckedChange={setLan} />}
        <div className="flex justify-end"><Button type="submit" variant="primary" busy={!!busy}>{p ? 'Save provider' : 'Add provider'}</Button></div>
      </form>
    </Dialog>
  );
}

function Provider({ p, prefix, platform, reload }: { p: AiProvider; prefix: string; platform?: boolean | undefined; reload: () => unknown }) {
  const { busy, run } = useAction(), [test, setTest] = useState<{ ok: boolean; latencyMs: number | null; models: string[]; error: string | null } | null>(null);
  const act = (name: string, path: string, method: string, body?: unknown, done?: string) => run(name, async () => { await api(`${prefix}${path}`, method, body); await reload(); }, done);
  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-3 py-2.5">
        <div className="min-w-0"><p className="font-medium">{p.name}{!p.enabled && <Badge className="ml-2">Off</Badge>}</p><p className="break-all text-xs text-muted">{KIND[p.kind]} at {p.baseUrl}{p.hasKey ? `, key ending in ${p.keyHint}` : ', no key'}</p></div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" busy={busy === 'test'} onClick={() => void run('test', async () => setTest(await api(`${prefix}/providers/${p.id}/test`, 'POST')))}>Test connection</Button>
          <ProviderForm prefix={prefix} platform={platform} provider={p} onDone={reload} trigger={<Button size="sm">Edit</Button>} />
          <Button size="sm" busy={busy === 'toggle'} onClick={() => void act('toggle', `/providers/${p.id}`, 'PATCH', { enabled: !p.enabled }, p.enabled ? 'Provider turned off' : 'Provider turned on')}>{p.enabled ? 'Turn off' : 'Turn on'}</Button>
          <Confirm title={`Delete ${p.name}?`} action="Delete provider" onConfirm={() => act('delete', `/providers/${p.id}`, 'DELETE', undefined, 'Provider deleted')} trigger={<Button size="sm" variant="danger">Delete</Button>}><p>This deletes the stored key and its {plural(p.models.length, 'model')}. Routes that use them lose those entries.</p></Confirm>
        </div>
      </div>
      {test && <p role="status" className="border-b border-line px-3 py-2">{test.ok ? <><span className="text-ok">Connected in {test.latencyMs} ms.</span> The provider lists {plural(test.models.length, 'model')}.</> : <span className="text-critical">{test.error}</span>}</p>}
      {p.models.length > 0 && <div ref={scrollable} className="relative overflow-x-auto"><table className="w-full text-left"><thead className="text-xs text-faint"><tr>{['Model', 'Context', 'Input price', 'Output price', ''].map((h) => <th key={h} scope="col" className="px-3 py-1.5 font-medium">{h || <span className="sr-only">Actions</span>}</th>)}</tr></thead><tbody>{p.models.map((m) => (
        <tr key={m.id} className="border-t border-line"><Cell><span className="font-mono text-xs">{m.model}</span>{m.kind === 'embedding' && <Badge className="ml-2">Embedding</Badge>}{!m.enabled && <Badge className="ml-2">Off</Badge>}</Cell><Cell className="tabular-nums text-muted">{m.contextWindow ? int(m.contextWindow) : 'Not set'}</Cell><Cell className="tabular-nums text-muted">{m.inputPrice === null ? 'Not set' : `$${m.inputPrice}`}</Cell><Cell className="tabular-nums text-muted">{m.outputPrice === null ? 'Not set' : `$${m.outputPrice}`}</Cell>
          <Cell right><span className="inline-flex gap-1"><ModelForm prefix={prefix} provider={p} model={m} onDone={reload} trigger={<Button size="sm" variant="ghost">Edit</Button>} /><Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void act(m.id, `/models/${m.id}`, 'PATCH', { enabled: !m.enabled })}>{m.enabled ? 'Turn off' : 'Turn on'}</Button><Confirm title={`Remove ${m.model}?`} action="Remove model" onConfirm={() => act('remove', `/models/${m.id}`, 'DELETE', undefined, 'Model removed')} trigger={<Button size="sm" variant="ghost">Remove</Button>}><p>Routes that use it fall back to their next model.</p></Confirm></span></Cell></tr>))}</tbody></table></div>}
      <div className="border-t border-line px-3 py-2.5"><ModelForm prefix={prefix} provider={p} known={test?.models ?? []} onDone={reload} trigger={<Button size="sm">Add model</Button>} />{!p.models.length && <span className="ml-3 text-muted">Add a model so that routes can use this provider.</span>}</div>
    </Panel>
  );
}
function ModelForm({ prefix, provider, model: m, known = [], onDone, trigger }: { prefix: string; provider: AiProvider; model?: AiModel; known?: string[]; onDone: () => unknown; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false), { busy, run } = useAction();
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { model: String(f.get('model')), contextWindow: num(f.get('contextWindow')), inputPrice: num(f.get('inputPrice')), cachedPrice: num(f.get('cachedPrice')), outputPrice: num(f.get('outputPrice')) };
    if (await run('save', async () => { await (m ? api(`${prefix}/models/${m.id}`, 'PATCH', body) : api(`${prefix}/providers/${provider.id}/models`, 'POST', { ...body, kind: f.get('kind') })); await onDone(); }, m ? 'Model saved' : 'Model added')) setOpen(false);
  };
  const price = (name: 'inputPrice' | 'cachedPrice' | 'outputPrice', label: string) => <Field label={label}>{(x) => <Input {...x} name={name} type="number" min={0} max={10000} step="any" defaultValue={m?.[name] ?? ''} />}</Field>;
  return (
    <Dialog open={open} onOpenChange={setOpen} trigger={trigger} title={m ? `Edit ${m.model}` : `Add a model from ${provider.name}`}>
      <form onSubmit={(e) => void submit(e)} className="grid gap-4">
        <Field label="Model ID" hint={known.length ? 'Suggestions come from the connection test.' : 'As the provider writes it. Test the connection first to get suggestions.'}>{(x) => <><Input {...x} name="model" required maxLength={120} list={`models-${provider.id}`} defaultValue={m?.model} className="font-mono text-xs" /><datalist id={`models-${provider.id}`}>{known.map((k) => <option key={k} value={k} />)}</datalist></>}</Field>
        {!m && <Field label="Used for">{(x) => <Select {...x} name="kind"><option value="chat">Reviews and chat</option><option value="embedding">Semantic search (embeddings)</option></Select>}</Field>}
        <Field label="Context window in tokens (optional)" hint="Patch keeps prompts below this. Without it, only the budget of the effort level applies.">{(x) => <Input {...x} name="contextWindow" type="number" min={1000} defaultValue={m?.contextWindow ?? ''} />}</Field>
        <div><p className="mb-1.5 text-muted">Prices in dollars per million tokens, used only for cost estimates. Copy them from the provider&apos;s price list.</p><div className="grid grid-cols-3 gap-3">{price('inputPrice', 'Input')}{price('cachedPrice', 'Cached input')}{price('outputPrice', 'Output')}</div></div>
        <div className="flex justify-end"><Button type="submit" variant="primary" busy={!!busy}>{m ? 'Save model' : 'Add model'}</Button></div>
      </form>
    </Dialog>
  );
}
function RouteRow({ purpose, config, prefix, platform, reload }: { purpose: RoutePurpose; config: Config; prefix: string; platform?: boolean | undefined; reload: () => unknown }) {
  const route = config.routes.find((r) => r.purpose === purpose), kind = purpose === 'embedding' ? 'embedding' : 'chat';
  const models = config.providers.flatMap((p) => p.models.filter((m) => m.kind === kind).map((m) => ({ id: m.id, label: `${m.model} (${p.name})` })));
  const saved = (route?.modelIds ?? []).filter((id) => models.some((m) => m.id === id));
  const [ids, setIds] = useState(saved), [budget, setBudget] = useState(route?.contextBudget ? String(route.contextBudget) : ''), { busy, run } = useAction();
  const dirty = ids.join() !== saved.join() || budget !== (route?.contextBudget ? String(route.contextBudget) : ''), review = (EFFORTS as readonly string[]).includes(purpose);
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run('save', async () => { await api(`${prefix}/routes`, 'PUT', { purpose, modelIds: ids, contextBudget: budget ? Number(budget) : null }); await reload(); }, 'Route saved'); }} className="grid items-start gap-x-4 gap-y-2 bg-panel px-3 py-3 md:grid-cols-[11rem_1fr_auto]">
      <span className="pt-1.5 font-medium">{purposeName(purpose)}</span>
      <div className="flex flex-wrap items-center gap-2">
        {ids.map((id, i) => <Select key={id} aria-label={`${purposeName(purpose)}, model ${i + 1}`} value={id} onChange={(e) => setIds(e.target.value ? ids.map((x, k) => (k === i ? e.target.value : x)) : ids.filter((_, k) => k !== i))}><option value="">Remove</option>{models.filter((m) => m.id === id || !ids.includes(m.id)).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</Select>)}
        {ids.length < 5 && ids.length < models.length && <Select aria-label={`${purposeName(purpose)}, add a model`} value="" onChange={(e) => setIds([...ids, e.target.value])}><option value="">{ids.length ? 'Add a fallback' : platform ? 'Choose a model' : 'Use this server\'s model'}</option>{models.filter((m) => !ids.includes(m.id)).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</Select>}
        {!models.length && <span className="pt-1.5 text-muted">{kind === 'embedding' ? 'Add an embedding model to turn on semantic search.' : 'Add a chat model first.'}</span>}
        {review && ids.length > 0 && <Input aria-label={`${purposeName(purpose)}, context budget in tokens`} type="number" min={4000} max={1000000} value={budget} onChange={(e) => setBudget(e.target.value)} placeholder={`${int(EFFORT[purpose as keyof typeof EFFORT].contextBudget)} tokens`} title="Context budget in tokens" className="w-40" />}
      </div>
      {dirty && <Button type="submit" size="sm" variant="primary" busy={!!busy}>Save route</Button>}
    </form>
  );
}
