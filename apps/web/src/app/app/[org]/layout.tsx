import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { OrgProvider } from '@/components/session';
import { Shell } from '@/components/shell';
import { requireMe } from '@/lib/server';

export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{ org: string }> }) {
  const { org: login } = await params, me = await requireMe(`/app/${login}`);
  const org = me.orgs.find((o) => o.login.toLowerCase() === login.toLowerCase());
  if (!org) notFound();
  return <OrgProvider org={org}><Shell org={org.login}>{children}</Shell></OrgProvider>;
}
