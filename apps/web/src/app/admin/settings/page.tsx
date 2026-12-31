'use client';
import type { PlatformSettings } from '@patch/core/shared';
import { useState } from 'react';
import { Button, Field, Input, Page, Section, State, Toggle } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';

const FLAGS: [keyof PlatformSettings['flags'], string, string][] = [
  ['signups', 'New sign-ups', 'When off, only people who already have an account can sign in.'], ['reviews', 'Reviews', 'When off, no new review starts. Running ones finish.'], ['chat', 'Repository chat', 'When off, existing conversations stay readable.'],
  ['fixes', 'Fixes', 'When off, nobody can create a fix, post it as a suggestion or open a fix pull request.'], ['sharedModels', 'Share the models of this server', 'When on, organizations without a provider of their own use yours, and you pay for it. When off, each one has to add its own.'], ['osvLookups', 'Dependency advisories', 'Sends package names and versions to the public OSV database at osv.dev.'],
];
const LIMITS: [keyof PlatformSettings['rateLimits'], string, string, number, number][] = [
  ['apiPerMinute', 'API requests per minute', 'For each signed-in user.', 10, 100_000], ['authPerMinute', 'Sign-in attempts per minute', 'For each address.', 3, 10_000], ['chatPerHour', 'Chat questions and fixes per hour', 'For each user.', 1, 100_000], ['manualReviewsPerHour', 'Manual reviews per hour', 'For each user.', 1, 100_000],
];
export default function SettingsPage() {
  const state = useApi<PlatformSettings>('/api/admin/settings', { revalidateOnFocus: false });
  return <Page title="Limits and features" description="Changes apply within seconds, without a restart."><State {...state} what="settings">{(d) => <Form key={JSON.stringify(d)} value={d} reload={() => state.mutate()} />}</State></Page>;
}
function Form({ value, reload }: { value: PlatformSettings; reload: () => unknown }) {
  const [v, setV] = useState(value), { busy, run } = useAction(), dirty = JSON.stringify(v) !== JSON.stringify(value);
  return (
    <form className="max-w-2xl" onSubmit={(e) => { e.preventDefault(); void run('save', async () => { await api('/api/admin/settings', 'PUT', v); await reload(); }, 'Settings saved'); }}>
      <Section title="Features"><div className="grid gap-4">{FLAGS.map(([k, name, hint]) => <Toggle key={k} label={name} hint={hint} checked={v.flags[k]} onCheckedChange={(on) => setV({ ...v, flags: { ...v.flags, [k]: on } })} />)}</div></Section>
      <Section title="Rate limits"><div className="grid gap-5 sm:grid-cols-2">{LIMITS.map(([k, name, hint, min, max]) => <Field key={k} label={name} hint={hint}>{(p) => <Input {...p} type="number" required min={min} max={max} value={Number.isNaN(v.rateLimits[k]) ? '' : v.rateLimits[k]} onChange={(e) => setV({ ...v, rateLimits: { ...v.rateLimits, [k]: e.target.valueAsNumber } })} />}</Field>)}</div></Section>
      <div className="mt-8 flex gap-2 border-t border-line pt-4"><Button type="submit" variant="primary" busy={!!busy} disabled={!dirty}>Save settings</Button>{dirty && <Button onClick={() => setV(value)}>Discard changes</Button>}</div>
    </form>
  );
}
