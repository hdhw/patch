import { StatusView } from '@/components/site/status';

export const metadata = { title: 'Status', description: 'Whether each part of Patch is working right now, and over the last 90 days.' };
export default function StatusPage() { return <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20"><StatusView /></div>; }
