'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

/** Filters live in the URL, so a filtered list can be shared and the back button works. */
export function useFilters<K extends string>(defaults: Record<K, string>) {
  const params = useSearchParams(), router = useRouter(), path = usePathname();
  const values = Object.fromEntries((Object.keys(defaults) as K[]).map((k) => [k, params.get(k) ?? defaults[k]])) as Record<K, string>;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const write = (v: Record<K, string>, p: number) => {
    // An empty value is kept when the default is not empty, or clearing that filter would bring the default back.
    const next = new URLSearchParams((Object.keys(v) as K[]).filter((k) => v[k] !== defaults[k]).map((k) => [k, v[k]]));
    if (p > 1) next.set('page', String(p));
    router.replace(next.size ? `${path}?${next}` : path, { scroll: false });
  };
  return { values, page, set: (change: Partial<Record<K, string>>) => write({ ...values, ...change }, 1), setPage: (p: number) => write(values, p), filtered: (Object.keys(defaults) as K[]).some((k) => values[k] !== defaults[k]) };
}
/** Waits for a pause in typing before it searches. */
export function useTyped(value: string, commit: (v: string) => void) {
  const [text, setText] = useState(value);
  useEffect(() => { const t = setTimeout(() => { if (text !== value) commit(text); }, 250); return () => clearTimeout(t); }, [text]);
  useEffect(() => { if (!value) setText(''); }, [value]);
  return [text, setText] as const;
}
