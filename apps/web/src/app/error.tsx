'use client';
import { Button } from '@/components/ui';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="mx-auto grid min-h-dvh max-w-md content-center gap-4 px-6"><h1 className="text-xl font-semibold">This page could not be loaded</h1><p className="text-muted">The Patch server did not answer as expected. Your data is not affected.{error.digest && ` Reference: ${error.digest}`}</p><div><Button variant="primary" onClick={reset}>Load again</Button></div></main>;
}
