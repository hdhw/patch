import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, Instrument_Sans } from 'next/font/google';
import type { ReactNode } from 'react';
import { Toasts } from '@/components/theme';
import './globals.css';

// Instrument Sans stays legible at 13px and has some character at headline size. Plex Mono tells 0/O and 1/l/I apart, which matters in a diff.
const sans = Instrument_Sans({ subsets: ['latin'], variable: '--font-ui' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '600'], variable: '--font-code' });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? 'http://localhost:3000'),
  title: { default: 'Patch: ship better code', template: '%s | Patch' },
  description: 'Patch reviews pull requests on GitHub. It reads the code around your change, checks each finding against the source, and comments on the lines that matter.',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: [{ media: '(prefers-color-scheme: dark)', color: '#09090b' }, { media: '(prefers-color-scheme: light)', color: '#fbfbfc' }] };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dark" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      {/* Runs before the first paint, so a light theme never flashes dark. */}
      <head><script dangerouslySetInnerHTML={{ __html: "try{var t=localStorage.getItem('theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}" }} /></head>
      <body>{children}<Toasts /></body>
    </html>
  );
}
