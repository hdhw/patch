import type { ReactNode } from 'react';
import { SessionProvider } from '@/components/session';
import { getConfig, requireMe } from '@/lib/server';

export default async function Layout({ children }: { children: ReactNode }) {
  const [me, config] = await Promise.all([requireMe('/app'), getConfig()]);
  return <SessionProvider me={me} config={config}>{children}</SessionProvider>;
}
