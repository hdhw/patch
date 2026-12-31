'use client';
import { type Role, roleAtLeast } from '@patch/core/shared';
import { Command } from 'cmdk';
import { Activity, BookOpen, Building2, ChartColumn, ChevronsUpDown, Coins, CreditCard, FolderGit2, GitPullRequest, History, KeyRound, LayoutList, ListTodo, LogOut, type LucideIcon, Menu as MenuIcon, MessageSquareCode, Network, Plus, ScrollText, Search, Settings, ShieldAlert, SlidersHorizontal, SunMoon, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Dialog as D } from 'radix-ui';
import { type ReactNode, useEffect, useState } from 'react';
import { api, useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { Org, RepoRow } from '@/lib/types';
import { Mark } from './logo';
import { useSession } from './session';
import { ThemeButton, toggleTheme } from './theme';
import { Avatar, Button, Menu, MenuItem, MenuLabel, MenuLine } from './ui';

type Item = [label: string, path: string, icon: LucideIcon];
const ORG: { title: string; items: Item[] }[] = [
  { title: 'Review', items: [['Overview', '', LayoutList], ['Pull requests', '/pulls', GitPullRequest], ['Review history', '/reviews', History], ['Security findings', '/findings', ShieldAlert]] },
  { title: 'Code', items: [['Repositories', '/repositories', FolderGit2], ['Repository intelligence', '/intelligence', Network], ['AI chat', '/chat', MessageSquareCode]] },
  { title: 'Organization', items: [['Usage and analytics', '/usage', ChartColumn], ['Members and audit log', '/organization', Building2], ['Billing', '/billing', CreditCard], ['Settings', '/settings', Settings]] },
];
const ADMIN: typeof ORG = [
  { title: 'Platform', items: [['Overview', '', LayoutList], ['Users', '/users', Users], ['Organizations', '/organizations', Building2]] },
  { title: 'Operations', items: [['Queues and jobs', '/queues', ListTodo], ['Service health', '/health', Activity], ['Usage and cost', '/usage', Coins], ['Audit log', '/audit', ScrollText]] },
  { title: 'Configuration', items: [['AI providers and routing', '/models', KeyRound], ['Limits and features', '/settings', SlidersHorizontal]] },
];
const signOut = () => api('/api/auth/logout', 'POST').finally(() => location.assign('/'));

export function Shell({ org, children }: { org: string | null; children: ReactNode }) {
  const { me, config } = useSession(), path = usePathname();
  const [drawer, setDrawer] = useState(false), [palette, setPalette] = useState(false);
  const base = org ? `/app/${org}` : '/admin', groups = org ? ORG : ADMIN;
  useEffect(() => setDrawer(false), [path]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  const current = me.orgs.find((o) => o.login === org);

  const nav = (
    <>
      <div className="p-2">
        <Menu align="start" trigger={
          <button type="button" className="flex h-10 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-raised" aria-label={`${current?.login ?? 'Patch administration'}, switch organization`}>
            {current ? <Avatar src={current.avatarUrl} name={current.login} className="size-6" /> : <Mark className="size-5" />}
            <span className="min-w-0 flex-1 truncate font-medium">{current?.login ?? 'Patch administration'}</span><ChevronsUpDown className="size-3.5 text-faint" aria-hidden="true" />
          </button>}>
          <MenuLabel>Organizations</MenuLabel>
          {me.orgs.map((o) => <MenuItem key={o.login} asChild><Link href={`/app/${o.login}`}><Avatar src={o.avatarUrl} name={o.login} />{o.login}</Link></MenuItem>)}
          <MenuItem asChild><a href="/api/install"><Plus className="size-4 text-muted" aria-hidden="true" />Install on another account</a></MenuItem>
          {me.user.isAdmin && <><MenuLine /><MenuItem asChild><Link href="/admin"><SlidersHorizontal className="size-4 text-muted" aria-hidden="true" />Patch administration</Link></MenuItem></>}
        </Menu>
      </div>
      <div className="px-2 pb-2"><button type="button" onClick={() => { setDrawer(false); setPalette(true); }} className="flex h-8 w-full items-center gap-2 rounded-md border border-line px-2 text-muted hover:border-line-strong hover:text-ink"><Search className="size-3.5" aria-hidden="true" />Search or jump to<kbd className="ml-auto font-sans text-xs text-faint">Ctrl K</kbd></button></div>
      <nav aria-label={org ? 'Organization' : 'Administration'} className="flex-1 overflow-y-auto px-2 pb-4">
        {groups.map((g) => (
          <div key={g.title} className="mt-3"><p className="px-2 pb-1 text-xs text-faint">{g.title}</p>
            <ul>{g.items.map(([text, p, Icon]) => {
              const href = base + p, on = p ? path.startsWith(href) : path === href;
              return <li key={p}><Link href={href} aria-current={on ? 'page' : undefined} className={cn('tap flex h-[1.875rem] items-center gap-2.5 rounded-md px-2 text-muted hover:bg-raised hover:text-ink', on && 'bg-raised font-medium text-ink')}><Icon className={cn('size-4 shrink-0 text-faint', on && 'text-accent-ink')} strokeWidth={1.75} aria-hidden="true" />{text}</Link></li>;
            })}</ul>
          </div>
        ))}
      </nav>
      <div className="flex items-center gap-1 border-t border-line p-2">
        <Menu align="start" trigger={<button type="button" className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left hover:bg-raised"><Avatar src={me.user.avatarUrl} name={me.user.login} /><span className="truncate">{me.user.login}</span></button>}>
          <MenuItem asChild><Link href="/docs"><BookOpen className="size-4 text-muted" aria-hidden="true" />Documentation</Link></MenuItem>
          <MenuItem onSelect={() => void signOut()}><LogOut className="size-4 text-muted" aria-hidden="true" />Sign out</MenuItem>
        </Menu>
        <ThemeButton />
      </div>
    </>
  );
  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only z-50 rounded-md bg-accent px-3 py-2 text-white focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
      <aside aria-label="Sidebar" className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line lg:flex">{nav}</aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {config?.devMode && <aside aria-label="Development mode" className="border-b border-line bg-accent-wash px-4 py-1.5 text-xs text-ink sm:px-8">Development mode. GitHub and the AI model are simulated on this server, so findings come from a script and nothing reaches a real repository.</aside>}
        <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-line bg-bg px-2 lg:hidden">
          <D.Root open={drawer} onOpenChange={setDrawer}>
            <D.Trigger asChild><Button variant="ghost" size="icon" aria-label="Open navigation"><MenuIcon className="size-5" aria-hidden="true" /></Button></D.Trigger>
            <D.Portal><D.Overlay className="fixed inset-0 z-40 bg-[#000]/60" /><D.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-line-strong bg-bg"><D.Title className="sr-only">Navigation</D.Title>{nav}</D.Content></D.Portal>
          </D.Root>
          <span className="truncate font-medium">{current?.login ?? 'Patch administration'}</span>
        </header>
        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
          {current?.suspended && <p role="alert" className="border-b border-line bg-del px-4 py-2 sm:px-8">Patch is suspended for this organization. Reviews and chat are off. Contact the administrator of this server.</p>}
          {current?.connected && <NeedsModel org={current} />}
          {children}
        </main>
      </div>
      <Palette open={palette} onOpenChange={setPalette} org={org} groups={groups} base={base} />
    </div>
  );
}

function NeedsModel({ org }: { org: { login: string; role: Role } }) {
  const { data } = useApi<Org>(`/api/orgs/${encodeURIComponent(org.login)}`);
  if (data?.hasModel !== false) return null;
  return <p role="status" className="border-b border-line bg-accent-wash px-4 py-2 sm:px-8">Reviews and chat need an AI provider of your own. {roleAtLeast(org.role, 'admin') ? <><Link href={`/app/${org.login}/settings`} className="tap font-medium text-accent-ink underline underline-offset-2">Add a provider and a model</Link>. You pay the provider directly.</> : 'Ask an admin of this organization to add one.'}</p>;
}

function Palette({ open, onOpenChange, org, groups, base }: { open: boolean; onOpenChange: (o: boolean) => void; org: string | null; groups: typeof ORG; base: string }) {
  const { me } = useSession(), router = useRouter();
  const { data: repos } = useApi<RepoRow[]>(open && org ? `/api/orgs/${org}/repos` : null);
  const go = (work: () => void) => () => { onOpenChange(false); work(); };
  const item = 'flex h-9 cursor-pointer items-center gap-2.5 rounded-sm px-2 data-[selected=true]:bg-raised';
  const group = '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-faint';
  return (
    <D.Root open={open} onOpenChange={onOpenChange}><D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-[#000]/60" />
      <D.Content aria-describedby={undefined} className="fixed left-1/2 top-[14vh] z-50 w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-lg border border-line-strong bg-panel shadow-[0_16px_48px_rgb(0_0_0/0.4)]">
        <D.Title className="sr-only">Search or jump to</D.Title>
        <Command loop label="Search pages and repositories">
          <Command.Input placeholder="Go to a page or repository" className="h-12 w-full border-b border-line bg-transparent px-4 text-[0.9375rem] outline-none placeholder:text-faint" />
          <Command.List className="max-h-[50vh] overflow-y-auto p-1.5">
            <Command.Empty className="px-3 py-8 text-center text-muted">Nothing matches. Try a repository or page name.</Command.Empty>
            <Command.Group heading="Pages" className={group}>{groups.flatMap((g) => g.items).map(([text, p, Icon]) => <Command.Item key={p} value={text} onSelect={go(() => router.push(base + p))} className={item}><Icon className="size-4 text-faint" aria-hidden="true" />{text}</Command.Item>)}</Command.Group>
            {!!repos?.length && <Command.Group heading="Repositories" className={group}>{repos.map((r) => <Command.Item key={r.id} value={r.fullName} onSelect={go(() => router.push(`${base}/repositories/${r.id}`))} className={item}><FolderGit2 className="size-4 text-faint" aria-hidden="true" />{r.fullName}</Command.Item>)}</Command.Group>}
            <Command.Group heading="Switch and settings" className={group}>
              {me.orgs.filter((o) => o.login !== org).map((o) => <Command.Item key={o.login} value={`organization ${o.login}`} onSelect={go(() => router.push(`/app/${o.login}`))} className={item}><Avatar src={o.avatarUrl} name={o.login} className="size-4" />Switch to {o.login}</Command.Item>)}
              <Command.Item value="toggle light dark theme" onSelect={go(toggleTheme)} className={item}><SunMoon className="size-4 text-faint" aria-hidden="true" />Switch theme</Command.Item>
              <Command.Item value="sign out" onSelect={go(() => void signOut())} className={item}><LogOut className="size-4 text-faint" aria-hidden="true" />Sign out</Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </D.Content>
    </D.Portal></D.Root>
  );
}
