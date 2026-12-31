import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import type { Config, Me } from './types';

const base = () => process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000';

/** The signed-in user, or null. Every API route checks access again; this only decides what to render. */
export const getMe = cache(async (): Promise<Me | null> => {
  const res = await fetch(`${base()}/api/me`, { headers: { cookie: (await cookies()).toString() }, cache: 'no-store' });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`The API answered ${res.status}`);
  return res.json() as Promise<Me>;
});
export const requireMe = async (returnTo: string) => (await getMe()) ?? redirect(`/signin?returnTo=${encodeURIComponent(returnTo)}`);

export const getConfig = cache(async (): Promise<Config | null> => {
  const res = await fetch(`${base()}/api/config`, { cache: 'no-store' }).catch(() => null);
  return res?.ok ? (res.json() as Promise<Config>) : null;
});
