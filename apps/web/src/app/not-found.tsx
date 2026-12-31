import Link from 'next/link';
import { button } from '@/lib/button';
import { Logo } from '@/components/logo';

export const metadata = { title: 'Not found' };
export default function NotFound() {
  return <main className="mx-auto grid min-h-dvh max-w-md content-center gap-4 px-6"><Logo /><h1 className="text-xl font-semibold">There is nothing at this address</h1><p className="text-muted">The page may have moved, or your GitHub account may not have access to it. Repository access follows your permissions on GitHub.</p><div className="flex gap-2"><Link href="/app" className={button({ variant: 'primary' })}>Open the dashboard</Link><Link href="/" className={button()}>Go to the home page</Link></div></main>;
}
