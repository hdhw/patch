import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Logo } from '@/components/logo';
import { button } from '@/lib/button';
import { getConfig, requireMe } from '@/lib/server';
import { Refresh } from './refresh';

export const metadata = { title: 'Set up Patch' };
export default async function Start({ searchParams }: { searchParams: Promise<{ requested?: string }> }) {
  const [me, config, { requested }] = await Promise.all([requireMe('/app'), getConfig(), searchParams]);
  const first = me.orgs.find((o) => o.connected) ?? me.orgs[0];
  if (first && !requested) redirect(`/app/${first.login}`);
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-lg content-center gap-7 px-6 py-12">
      {config?.devMode && <p className="rounded-md border border-line bg-accent-wash px-3 py-2 text-xs">Development mode. GitHub is simulated, so installing takes one click and touches no real account.</p>}
      <Logo />
      {requested ? (
        <><div><h1 className="text-2xl font-semibold tracking-tight">Waiting for approval</h1><p className="mt-2 text-sm leading-6 text-muted">Your organization needs an owner to approve the app. GitHub has sent them the request. Come back here once it is approved.</p></div><div className="flex gap-2"><Refresh label="Check again" />{first && <Link href={`/app/${first.login}`} className={button({ size: 'lg' })}>Open {first.login}</Link>}</div></>
      ) : (
        <>
          <div><h1 className="text-2xl font-semibold tracking-tight">Choose what Patch can read, {me.user.login}</h1><p className="mt-2 text-sm leading-6 text-muted">You install Patch as a GitHub App, on your own account or on an organization, and pick the repositories. GitHub shows the permissions before you confirm. After that, you add a key from your AI provider.</p></div>
          <dl className="grid gap-px overflow-hidden rounded-md border border-line bg-line">{[['Contents', 'Read code for context. Write is used only when you ask for a fix branch.'], ['Pull requests', 'Read changes, and post the review and its comments.'], ['Metadata', 'Repository names and who can open them.']].map(([k, v]) => <div key={k} className="grid gap-1 bg-panel px-3 py-2.5 sm:grid-cols-[7rem_1fr]"><dt className="font-medium">{k}</dt><dd className="text-muted">{v}</dd></div>)}</dl>
          <div className="flex flex-wrap items-center gap-2"><a href="/api/install" className={button({ variant: 'primary', size: 'lg' })}>Install on GitHub</a><Refresh label="I already have access" /></div>
          <p className="text-muted">If a colleague installed Patch already, you join their organization when your GitHub account can read one of its repositories.</p>
        </>
      )}
    </main>
  );
}
