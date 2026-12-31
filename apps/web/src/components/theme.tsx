'use client';
import { Moon, Sun } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { Toaster } from 'sonner';
import { Button } from './ui';

type Theme = 'dark' | 'light';
const subscribe = (f: () => void) => {
  const o = new MutationObserver(f);
  o.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return () => o.disconnect();
};
export const useTheme = () => useSyncExternalStore<Theme>(subscribe, () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'), () => 'dark');
export function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch { /* Private windows may refuse storage. The theme still changes for this page. */ }
}
export function ThemeButton() {
  const theme = useTheme(), Icon = theme === 'dark' ? Sun : Moon;
  return <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label={`Switch to the ${theme === 'dark' ? 'light' : 'dark'} theme`}><Icon className="size-4" aria-hidden="true" /></Button>;
}
export const Toasts = () => <Toaster theme={useTheme()} position="bottom-right" toastOptions={{ style: { background: 'var(--panel)', border: '1px solid var(--line-strong)', color: 'var(--ink)', borderRadius: 6, fontFamily: 'inherit' } }} />;
