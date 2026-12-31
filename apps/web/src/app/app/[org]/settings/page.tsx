'use client';
import { ExternalLink } from 'lucide-react';
import { type FormEvent } from 'react';
import { AiConfig } from '@/components/ai-config';
import { useOrg } from '@/components/session';
import { Button, Confirm, Field, Input, Page, Section, State, TextLink } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { label } from '@/lib/format';
import type { Org } from '@/lib/types';

export default function SettingsPage() {
  const org = useOrg(), { busy, run } = useAction(), state = useApi<Org>(org.api);
  const save = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const retentionDays = Number(new FormData(e.currentTarget).get('days')); void run('save', async () => { await api(org.api, 'PATCH', { retentionDays }); await state.mutate(); }, 'Retention saved'); };
  return (
    <Page title="Settings" description="Repository rules are set per repository. This page covers the whole organization.">
      <State {...state} what="settings">{(d) => (
        <>
          <Section title="GitHub connection">
            {d.connected || d.githubSuspended ? (
              <>
                {d.githubSuspended && <p role="alert" className="mb-2 text-critical">The app is suspended on GitHub, so Patch cannot read or comment. Unsuspend it from the installation page.</p>}
                <p className="max-w-2xl text-muted">Installed on {d.login}. Permissions granted: {Object.entries(d.permissions ?? {}).map(([k, v]) => `${label(k).toLowerCase()} (${v})`).join(', ') || 'none reported'}.</p>
                <div className="mt-3 flex flex-wrap gap-2">{d.installationUrl && <Button asChild><a href={d.installationUrl} target="_blank" rel="noreferrer">Change repositories on GitHub<ExternalLink className="size-3.5" aria-hidden="true" /></a></Button>}
                  {org.can('owner') && <Confirm title={`Uninstall Patch from ${d.login}?`} action="Uninstall and delete data" trigger={<Button variant="danger">Uninstall Patch</Button>} onConfirm={async () => { const ok = await run('uninstall', () => api(`${org.api}/installation`, 'DELETE')); if (ok) location.assign('/app'); return ok; }}><p>This removes the GitHub App from {d.login} and deletes every repository index, review, finding and chat Patch stored for it. It cannot be undone.</p><p>A paid subscription is not cancelled by this. Cancel it from the billing page first.</p></Confirm>}</div>
              </>
            ) : <><p className="text-muted">Patch is not installed on this account.</p><Button asChild variant="primary" className="mt-3"><a href="/api/install">Install on GitHub</a></Button></>}
          </Section>
          <Section title="Data retention">
            <form key={d.retentionDays} onSubmit={save}><Field label="Delete reviews, findings and chats after (days)" hint={`Between 7 and ${d.planRetentionDays} on your plan. The code index is kept while a repository is connected.`}>{(p) => <div className="flex gap-2"><Input {...p} name="days" type="number" min={7} max={d.planRetentionDays} required defaultValue={d.retentionDays ?? d.planRetentionDays} disabled={!org.can('admin')} className="w-28" />{org.can('admin') && <Button type="submit" busy={busy === 'save'}>Save retention</Button>}</div>}</Field></form>
          </Section>
          {org.can('admin') ? <div className="mt-9"><AiConfig prefix={org.api} /></div> : <Section title="AI providers"><p className="text-muted">Organization admins manage providers and keys. <TextLink href="/docs/providers">How providers work</TextLink></p></Section>}
        </>
      )}</State>
    </Page>
  );
}
