'use client';
import { type Severity, SEVERITIES } from '@patch/core/shared';
import Link from 'next/link';
import { DailyBars, Meter } from '@/components/chart';
import { ReviewTable } from '@/components/rows';
import { useOrg } from '@/components/session';
import { live, SeverityMark } from '@/components/status';
import { Button, Empty, Page, Panel, Section, State, TextLink, Time } from '@/components/ui';
import { useApi } from '@/lib/api';
import { int, plural, seconds } from '@/lib/format';
import type { Overview } from '@/lib/types';

export default function OverviewPage() {
  const org = useOrg();
  const state = useApi<Overview>(`${org.api}/overview`, { refreshInterval: (d) => (d?.recent.some((r) => live(r.status)) ? 3000 : 30_000) });
  return <Page title="Overview" description="The last 30 days, for the repositories you can open on GitHub."><State {...state} what="the overview" rows={8}>{(d) => (d.repositories.enabled ? <Loaded d={d} /> : <FirstRun d={d} />)}</State></Page>;
}

function FirstRun({ d }: { d: Overview }) {
  const org = useOrg();
  if (!org.connected) return <Empty title="Patch is not installed on this account" action={<Button asChild variant="primary"><a href="/api/install">Install on GitHub</a></Button>}>Install the GitHub App and choose which repositories it can read. You can change the selection later.</Empty>;
  return <Empty title={d.repositories.total ? 'No repository is connected' : 'You cannot see any repository here'} action={<Button asChild variant="primary"><Link href={`${org.base}/repositories`}>Choose repositories</Link></Button>}>{d.repositories.total ? 'Connect one to have its pull requests reviewed.' : 'Patch shows the repositories that both the GitHub App and your own GitHub account can read.'}</Empty>;
}

function Loaded({ d }: { d: Overview }) {
  const org = useOrg(), open = SEVERITIES.filter((s) => d.openBySeverity[s]), handled = (d.outcomes.resolved ?? 0) + (d.outcomes.dismissed ?? 0), found = handled + (d.outcomes.open ?? 0);
  return (
    <>
      {/* What needs a person comes first. Totals come after. */}
      <div className="grid gap-x-10 gap-y-9 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0">
          <Section title="Needs attention" hint="Open high and critical findings on pull requests that are still open.">
            {d.attention.length ? <ul className="overflow-hidden rounded-md border border-line bg-panel">{d.attention.map((f) => (
              <li key={f.id} className="border-b border-line last:border-0"><Link href={`${org.base}/reviews/${f.reviewId}`} className="grid gap-x-4 gap-y-0.5 px-3 py-2.5 hover:bg-raised sm:grid-cols-[5rem_1fr_auto]"><SeverityMark severity={f.severity} /><span className="min-w-0"><span className="font-medium">{f.title}</span><span className="mt-0.5 block break-all text-xs text-muted">{f.repo} #{f.number}, <span className="font-mono">{f.path}:{f.startLine}</span></span></span><span className="text-xs text-muted"><Time at={f.createdAt} /></span></Link></li>))}</ul>
              : <p className="rounded-md border border-dashed border-line-strong px-4 py-6 text-muted">Nothing is waiting. No open pull request has a high or critical finding.</p>}
          </Section>
          <Section title="How many reviews ran each day?" hint={`${plural(d.completed, 'review')} finished in the last 30 days. ${d.completedPrior ? `${int(d.completedPrior)} finished in the 30 days before.` : 'None finished in the 30 days before.'}`}>
            {d.days.some((x) => x.completed || x.failed) ? <DailyBars rows={d.days} unit="" caption="Reviews per day" series={[{ key: 'completed', label: 'Completed', color: 'var(--chart-1)' }, { key: 'failed', label: 'Failed', color: 'var(--critical)' }]} /> : <p className="text-muted">No reviews yet. Open a pull request, or start a review from the <TextLink href={`${org.base}/pulls`}>pull requests page</TextLink>.</p>}
          </Section>
        </div>
        <Panel className="grid content-start gap-5 self-start p-4">
          <Meter label="Reviews this month" {...d.quota} />
          <Fact name="Median review time" value={d.medianSeconds === null ? 'No reviews yet' : seconds(d.medianSeconds)} />
          <Fact name="Repositories connected" value={`${d.repositories.enabled} of ${d.repositories.total}`} note={d.repositories.indexed < d.repositories.enabled ? `${d.repositories.enabled - d.repositories.indexed} not indexed yet` : undefined} />
          <div><p className="text-muted">Open findings</p>{open.length ? <ul className="mt-1.5 grid gap-1.5">{open.map((s: Severity) => <li key={s}><Link href={`${org.base}/findings?category=&severity=${s}`} className="tap flex items-center justify-between hover:underline"><SeverityMark severity={s} /><span className="tabular-nums">{d.openBySeverity[s]}</span></Link></li>)}</ul> : <p className="mt-0.5 font-medium">None</p>}</div>
          {found > 0 && <Fact name="Findings handled" value={`${handled} of ${found}`} note={`${d.outcomes.resolved ?? 0} resolved, ${d.outcomes.dismissed ?? 0} dismissed`} />}
        </Panel>
      </div>
      <Section title="Latest reviews" actions={<TextLink href={`${org.base}/reviews`}>All reviews</TextLink>}>{d.recent.length ? <ReviewTable rows={d.recent} /> : <p className="text-muted">Reviews show up here as they run.</p>}</Section>
    </>
  );
}
const Fact = ({ name, value, note }: { name: string; value: string; note?: string | undefined }) => <div><p className="text-muted">{name}</p><p className="mt-0.5 text-[0.9375rem] font-medium tabular-nums">{value}</p>{note && <p className="text-xs text-muted">{note}</p>}</div>;
