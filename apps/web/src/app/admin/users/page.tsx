'use client';
import { SearchBox } from '@/components/filters';
import { useSession } from '@/components/session';
import { Avatar, Badge, Button, Cell, Confirm, Empty, Menu, MenuItem, Page, Pager, State, Table, Time } from '@/components/ui';
import { api, query, useAction, useApi } from '@/lib/api';
import { useFilters } from '@/lib/filters';
import type { List } from '@/lib/types';

interface User { id: string; login: string; name: string | null; avatarUrl: string | null; isAdmin: boolean; suspended: boolean; createdAt: string; lastSeenAt: string; orgs: number }
export default function Users() {
  const { me } = useSession(), f = useFilters({ q: '' }), { run } = useAction(), state = useApi<List<User>>(`/api/admin/users${query({ ...f.values, page: f.page })}`);
  const change = (u: User, body: object, done: string) => run(u.id, async () => { await api(`/api/admin/users/${u.id}`, 'PATCH', body); await state.mutate(); }, done);
  return (
    <Page title="Users" description="Everyone who has signed in.">
      <div className="mb-3"><SearchBox label="Search login or name" value={f.values.q} onChange={(q) => f.set({ q })} /></div>
      <State {...state} what="users">{(d) => (d.items.length ? <><Table head={['Person', { label: 'Organizations', right: true }, { label: 'Joined', right: true }, { label: 'Last active', right: true }, { label: 'Actions', hide: true }]}>{d.items.map((u) => (
        <tr key={u.id}><Cell><span className="flex items-center gap-2.5"><Avatar src={u.avatarUrl} name={u.login} className="size-6" /><span className="font-medium">{u.login}</span><span className="text-muted">{u.name}</span>{u.isAdmin && <Badge>Administrator</Badge>}{u.suspended && <Badge className="text-critical">Suspended</Badge>}</span></Cell><Cell right>{u.orgs}</Cell><Cell right className="text-muted"><Time at={u.createdAt} /></Cell><Cell right className="text-muted"><Time at={u.lastSeenAt} /></Cell>
          <Cell right>{u.id !== me.user.id && <span className="inline-flex gap-1">{u.suspended ? <Button size="sm" onClick={() => void change(u, { suspended: false }, `${u.login} can sign in again`)}>Restore access</Button> : <Confirm title={`Suspend ${u.login}?`} action="Suspend user" onConfirm={() => change(u, { suspended: true }, `${u.login} is suspended`)} trigger={<Button size="sm">Suspend</Button>}><p>This ends their sessions and blocks new sign-ins until you restore access.</p></Confirm>}
            <Menu trigger={<Button size="sm" variant="ghost">Role</Button>}><MenuItem onSelect={() => void change(u, { isAdmin: !u.isAdmin }, u.isAdmin ? `${u.login} is no longer an administrator` : `${u.login} is now an administrator`)}>{u.isAdmin ? 'Remove administrator role' : 'Make administrator of this server'}</MenuItem></Menu></span>}</Cell></tr>))}</Table><Pager page={f.page} hasMore={d.hasMore} onPage={f.setPage} /></> : <Empty title="Nobody matches this search" />)}</State>
    </Page>
  );
}
