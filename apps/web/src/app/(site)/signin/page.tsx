import { redirect } from 'next/navigation';
import { button } from '@/lib/button';
import { getConfig, getMe } from '@/lib/server';

export const metadata = { title: 'Sign in' };
const ERRORS: Record<string, string> = {
  expired: 'Your session has ended. Sign in again to continue.', denied: 'GitHub did not give Patch access, because the request was cancelled.', github: 'GitHub did not answer as expected. Try again in a moment.',
  suspended: 'This account is suspended on Patch. Ask the administrator of this server.', signups_closed: 'New accounts are closed at the moment. People who already have one can sign in.',
};
export default async function SignIn({ searchParams }: { searchParams: Promise<{ error?: string; returnTo?: string }> }) {
  const { error, returnTo } = await searchParams, to = typeof returnTo === 'string' && /^\/(?![/\\])/.test(returnTo) ? returnTo : '/app';
  const [me, config] = await Promise.all([getMe().catch(() => null), getConfig()]);
  if (me && !error) redirect(to);
  return (
    <div className="mx-auto grid max-w-md gap-6 px-6 py-16 sm:py-24">
      <div><h1 className="text-2xl font-semibold tracking-tight">Sign in to Patch</h1><p className="mt-2 text-[0.9375rem] leading-6 text-muted">Patch uses your GitHub account to know which repositories you can see. There is no separate password.</p></div>
      {error && <p role="alert" className="rounded-md border border-line-strong bg-panel px-3 py-2.5">{ERRORS[error] ?? 'Signing in did not work. Try again.'}</p>}
      {!config && <p role="alert" className="rounded-md border border-line-strong bg-panel px-3 py-2.5 text-critical">The Patch API is not answering, so signing in will not work right now.</p>}
      {config?.devMode && <p className="rounded-md border border-line bg-accent-wash px-3 py-2.5">Development mode. GitHub is simulated here, so you sign in as a test user and no real account is touched.</p>}
      <a href={`/api/auth/github?returnTo=${encodeURIComponent(to)}`} className={button({ variant: 'primary', size: 'lg' })}>Continue with GitHub</a>
      <p className="text-muted">Signing in does not give Patch access to code. You choose the repositories in the next step. See <a href="/docs/privacy" className="text-accent-ink hover:underline">what Patch stores</a>.</p>
    </div>
  );
}
