'use client';
import { EFFORT, EFFORTS, REVIEW_STATUSES } from '@patch/core/shared';
import { Filters, Pick, RepoPick } from '@/components/filters';
import { ReviewTable } from '@/components/rows';
import { useOrg } from '@/components/session';
import { live } from '@/components/status';
import { Button, Empty, Page, Pager, State, TextLink } from '@/components/ui';
import { query, useApi } from '@/lib/api';
import { useFilters } from '@/lib/filters';
import { label } from '@/lib/format';
import type { List, ReviewRow } from '@/lib/types';

const NONE = { status: '', effort: '', repo: '', pull: '' };
export default function Reviews() {
  const org = useOrg(), f = useFilters(NONE);
  const state = useApi<List<ReviewRow>>(`${org.api}/reviews${query({ ...f.values, page: f.page })}`, { refreshInterval: (d) => (d?.items.some((r) => live(r.status)) ? 3000 : 30_000) });
  return (
    <Page title="Review history" description="Every review Patch has run, including the ones that failed or were replaced.">
      <Filters>
        <RepoPick value={f.values.repo} onChange={(repo) => f.set({ repo })} />
        <Pick label="Result" all="Any result" value={f.values.status} onChange={(status) => f.set({ status })} options={REVIEW_STATUSES.map((s) => ({ value: s, label: label(s) }))} />
        <Pick label="Effort" all="Any effort" value={f.values.effort} onChange={(effort) => f.set({ effort })} options={EFFORTS.map((e) => ({ value: e, label: EFFORT[e].label }))} />
        {f.filtered && <Button variant="ghost" onClick={() => f.set(NONE)}>Clear filters</Button>}
      </Filters>
      <State {...state} what="reviews">{(d) => (d.items.length ? <><ReviewTable rows={d.items} /><Pager page={f.page} hasMore={d.hasMore} onPage={f.setPage} /></>
        : f.filtered ? <Empty title="No review matches these filters" action={<Button onClick={() => f.set(NONE)}>Clear filters</Button>} /> : <Empty title="No reviews yet">Patch reviews a pull request when it opens. You can also start one from the <TextLink href={`${org.base}/pulls`}>pull requests page</TextLink>.</Empty>)}</State>
    </Page>
  );
}
