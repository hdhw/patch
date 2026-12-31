'use client';
import { Button } from '@/components/ui';
import { api, useAction } from '@/lib/api';

export function Refresh({ label }: { label: string }) {
  const { busy, run } = useAction();
  return <Button size="lg" busy={!!busy} onClick={() => void run('sync', async () => {
    const before = JSON.stringify((await api<{ orgs: unknown[] }>('/api/me')).orgs);
    await api('/api/me/sync', 'POST');
    if (JSON.stringify((await api<{ orgs: unknown[] }>('/api/me')).orgs) === before) throw new Error('GitHub does not list a new account with Patch installed yet.');
    location.assign('/app');
  })}>{label}</Button>;
}
