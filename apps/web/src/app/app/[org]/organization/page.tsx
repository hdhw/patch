'use client';
import { type Role, ROLES, roleAtLeast } from '@patch/core/shared';
import { AuditLog } from '@/components/audit';
import { useOrg, useSession } from '@/components/session';
import { Avatar, Button, Cell, Confirm, Page, Section, Select, State, Table, Time } from '@/components/ui';
import { api, useAction, useApi } from '@/lib/api';
import { label } from '@/lib/format';
import type { Member } from '@/lib/types';

export default function Organization() {
  const org = useOrg(), { me } = useSession(), { busy, run } = useAction(), state = useApi<Member[]>(`${org.api}/members`);
  const change = (m: Member, role: string) => run(m.userId, async () => { await api(`${org.api}/members`, 'PATCH', { userId: m.userId, role }); await state.mutate(); }, `${m.login} is now ${role === 'member' ? 'a member' : `an ${role}`}`);
  const remove = (m: Member) => run('remove', async () => { await api(`${org.api}/members`, 'DELETE', { userId: m.userId }); await state.mutate(); }, `${m.login} was removed`);
  return (
    <Page title="Members and audit log" description="People join when they sign in with a GitHub account that can read a repository here. They only ever see the repositories they can open on GitHub.">
      <Section title="Members" hint="Members read reviews and start them. Admins also change settings, repositories and AI providers. Owners also manage roles, billing and the installation.">
        <State {...state} what="members">{(rows) => (
          <Table head={['Person', 'Role', { label: 'Last active', right: true }, { label: 'Actions', hide: true }]}>
            {rows.map((m) => (
              <tr key={m.userId}><Cell><span className="flex items-center gap-2.5"><Avatar src={m.avatarUrl} name={m.login} className="size-6" /><span><span className="font-medium">{m.login}</span>{m.name && <span className="ml-2 text-muted">{m.name}</span>}{m.userId === me.user.id && <span className="ml-2 text-muted">(you)</span>}</span></span></Cell>
                <Cell>{org.can('owner') ? <Select aria-label={`Role of ${m.login}`} value={m.role} disabled={busy === m.userId} onChange={(e) => void change(m, e.target.value)}>{ROLES.map((r: Role) => <option key={r} value={r}>{label(r)}</option>)}</Select> : label(m.role)}</Cell>
                <Cell right className="text-muted"><Time at={m.lastSeenAt} /></Cell>
                <Cell right>{org.can('admin') && roleAtLeast(org.role, m.role) && m.userId !== me.user.id && <Confirm title={`Remove ${m.login}?`} action="Remove member" onConfirm={() => remove(m)} trigger={<Button size="sm" variant="ghost">Remove</Button>}><p>{m.login} loses access to this organization on Patch and stays out, even with access on GitHub.</p></Confirm>}</Cell></tr>
            ))}
          </Table>
        )}</State>
      </Section>
      {org.can('admin') ? <Section title="Audit log"><AuditLog path={`${org.api}/audit`} /></Section> : <p className="mt-9 text-muted">Admins can also see the audit log here.</p>}
    </Page>
  );
}
