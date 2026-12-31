import { EFFORT, PLAN_IDS, PLANS } from '@patch/core/shared';
import Link from 'next/link';
import { button } from '@/lib/button';
import { int } from '@/lib/format';
import { getConfig } from '@/lib/server';

export const metadata = { title: 'Pricing', description: 'What each Patch plan includes.' };
export const dynamic = 'force-dynamic';
export default async function Pricing() {
  const config = await getConfig();
  return (
    <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">Pricing</h1>
      <p className="mt-3 max-w-2xl text-[0.9375rem] leading-6 text-muted">You pay per organization, not per person. A review counts once, whatever its effort level or size.</p>
      <ul className="mt-9 divide-y divide-line border-y border-line">{PLAN_IDS.map((id) => { const p = PLANS[id]; return (
        <li key={id} className="grid gap-x-8 gap-y-2 py-6 sm:grid-cols-[11rem_1fr]">
          <div><h2 className="text-lg font-semibold">{p.name}</h2><p className="mt-0.5 text-[0.9375rem]">{p.price ? <>${p.price} <span className="text-muted">per month</span></> : 'Free'}</p></div>
          <div className="text-[0.9375rem] leading-6"><p>{p.description}</p><p className="mt-1.5 text-muted">{int(p.reviewsPerMonth)} reviews a month. {p.efforts.map((e) => EFFORT[e].label).join(', ')} effort. Reviews and findings are kept for up to {p.retentionDays} days.</p></div>
        </li>); })}</ul>
      <p className="mt-6 max-w-2xl text-[0.9375rem] leading-6 text-muted">You connect your own AI provider, and it bills you for the tokens. The plan does not include them. Every plan has all repositories and members, chat and fixes. When the monthly reviews run out, automatic reviews are skipped until the next month. Nothing is charged on top.</p>
      <div className="mt-7 flex flex-wrap items-center gap-4"><Link href="/app" className={button({ variant: 'primary', size: 'lg' })}>Start on the Free plan</Link>{config && !config.payments && <p className="max-w-sm text-muted">Paid plans cannot be bought yet on this server, because payments are not set up.</p>}{config?.payments && <p className="max-w-sm text-muted">You can change to a paid plan from the billing page of your organization.</p>}</div>
    </div>
  );
}
