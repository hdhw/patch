'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import useSWR, { mutate, type SWRConfiguration } from 'swr';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
export async function api<T = { ok: true }>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }).catch(() => {
    throw new ApiError(0, 'offline', 'Could not reach Patch. Check your connection.');
  });
  await check(res);
  return res.json() as Promise<T>;
}
export async function check(res: Response) {
  if (res.ok) return;
  if (res.status === 401) location.assign(`/signin?error=expired&returnTo=${encodeURIComponent(location.pathname + location.search)}`);
  const error = ((await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null)?.error;
  throw new ApiError(res.status, error?.code ?? 'server', error?.message ?? 'Patch did not answer. Try again in a moment.');
}

export const useApi = <T>(path: string | null, options?: SWRConfiguration<T, ApiError>) => useSWR<T, ApiError>(path, api, { keepPreviousData: true, shouldRetryOnError: (e) => (e as ApiError).status >= 500 || (e as ApiError).status === 0, errorRetryCount: 3, ...options });

/** Runs a change, shows its error, and tells the button when it is busy. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  return {
    busy,
    run: async (name: string, work: () => Promise<unknown>, done?: string) => {
      if (busy) return false;
      setBusy(name);
      try {
        await work();
        // SWR would otherwise reuse a list it loaded in the last two seconds, from before the change.
        void mutate(() => true);
        if (done) toast.success(done);
        return true;
      } catch (e) {
        toast.error((e as Error).message);
        return false;
      } finally {
        setBusy(null);
      }
    },
  };
}
export const query = (values: Record<string, string | number | null | undefined>) => {
  const s = new URLSearchParams(Object.entries(values).filter(([, v]) => v !== '' && v !== null && v !== undefined).map(([k, v]) => [k, String(v)])).toString();
  return s ? `?${s}` : '';
};
