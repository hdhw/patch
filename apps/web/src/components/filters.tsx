'use client';
import { useApi } from '@/lib/api';
import { useTyped } from '@/lib/filters';
import type { RepoRow } from '@/lib/types';
import { useOrg } from './session';
import { Input, Select } from './ui';

export const Filters = ({ children }: { children: React.ReactNode }) => <div className="mb-3 flex flex-wrap items-center gap-2">{children}</div>;
export function SearchBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [text, setText] = useTyped(value, onChange);
  return <Input type="search" aria-label={label} placeholder={label} value={text} onChange={(e) => setText(e.target.value)} className="w-full sm:w-64" />;
}
export const Pick = ({ label, value, onChange, all, options }: { label: string; value: string; onChange: (v: string) => void; all?: string; options: { value: string; label: string }[] }) => (
  <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{all && <option value="">{all}</option>}{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
);
export function RepoPick({ value, onChange, all = 'All repositories' }: { value: string; onChange: (v: string) => void; all?: string }) {
  const org = useOrg(), { data } = useApi<RepoRow[]>(`${org.api}/repos`);
  return <Pick label="Repository" value={value} onChange={onChange} all={all} options={(data ?? []).filter((r) => r.enabled).map((r) => ({ value: r.id, label: r.fullName }))} />;
}
