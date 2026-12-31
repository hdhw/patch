import type { ReactNode } from 'react';
import { Footer, Header } from '@/components/site/chrome';

export default function SiteLayout({ children }: { children: ReactNode }) {
  return <div className="flex min-h-dvh flex-col"><a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-panel focus:p-3">Skip to content</a><Header /><main id="main" className="flex-1">{children}</main><Footer /></div>;
}
