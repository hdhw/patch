'use client';
import { Menu as MenuIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { button } from '@/lib/button';
import { cn } from '@/lib/cn';
import { Logo } from '../logo';
import { ThemeButton } from '../theme';
import { Button, Menu, MenuItem } from '../ui';

const LINKS = [['Docs', '/docs'], ['Pricing', '/pricing'], ['Changelog', '/changelog'], ['Status', '/status']] as const;
export function Header() {
  const path = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:px-6">
        <Link href="/" aria-label="Patch home"><Logo /></Link>
        <nav aria-label="Main" className="hidden gap-1 sm:flex">{LINKS.map(([t, h]) => <Link key={h} href={h} aria-current={path.startsWith(h) ? 'page' : undefined} className={cn('tap inline-flex items-center rounded-md px-2.5 py-1.5 text-sm hover:text-ink', path.startsWith(h) ? 'text-ink' : 'text-muted')}>{t}</Link>)}</nav>
        <div className="ml-auto flex items-center gap-1.5"><ThemeButton /><Link href="/signin" className={button({ className: 'tap' })}>Sign in</Link>
          <div className="sm:hidden"><Menu trigger={<Button variant="ghost" size="icon" aria-label="Open menu"><MenuIcon className="size-4" aria-hidden="true" /></Button>}>{LINKS.map(([t, h]) => <MenuItem key={h} asChild><Link href={h}>{t}</Link></MenuItem>)}</Menu></div>
        </div>
      </div>
    </header>
  );
}
export const Footer = () => (
  <footer className="border-t border-line"><div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-8 text-muted sm:px-6">
    <Logo /><nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-1">{[...LINKS, ['Data and privacy', '/docs/privacy'] as const].map(([t, h]) => <Link key={h} href={h} className="tap inline-flex items-center hover:text-ink">{t}</Link>)}</nav>
    <p className="sm:ml-auto">Patch is not affiliated with GitHub.</p>
  </div></footer>
);
