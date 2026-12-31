import { Prose } from '@/components/site/prose';
import { readContent } from '@/lib/docs';

export const metadata = { title: 'Changelog', description: 'What changed in each version of Patch.' };
export default async function Changelog() {
  return <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20"><h1 className="mb-8 text-3xl font-semibold tracking-tight">Changelog</h1><Prose>{await readContent('changelog.md')}</Prose></div>;
}
