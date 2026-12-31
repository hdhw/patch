import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { SessionProvider } from '@/components/session';
import { Shell } from '@/components/shell';
import { getConfig, requireMe } from '@/lib/server';

export const metadata = { title: 'Administration' };
export default async function Layout({ children }: { children: ReactNode }) {
  const [me, config] = await Promise.all([requireMe('/admin'), getConfig()]);
  if (!me.user.isAdmin) notFound();
  return <SessionProvider me={me} config={config}><Shell org={null}>{children}</Shell></SessionProvider>;
}
