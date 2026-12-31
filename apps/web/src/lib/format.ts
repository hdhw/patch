export const int = (n: number) => n.toLocaleString('en-US');
export const compact = (n: number) => (n < 10_000 ? int(n) : new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n));
export const usd = (n: number) => `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}`;
export const seconds = (s: number) => (s < 1 ? `${Math.round(s * 1000)} ms` : s < 60 ? `${s.toFixed(s < 10 ? 1 : 0)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
export const plural = (n: number, one: string, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`;
export const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll('-', ' ').replaceAll('_', ' ');
export const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const units: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3600], ['minute', 60]];
export function ago(date: string) {
  const s = (new Date(date).getTime() - Date.now()) / 1000;
  const [unit, size] = units.find(([, u]) => Math.abs(s) >= u) ?? ['second', 1];
  return unit === 'second' ? 'just now' : new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' }).format(Math.round(s / size), unit);
}
