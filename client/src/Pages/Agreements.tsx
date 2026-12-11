/**
 * «توافق‌ها»: every agreement (one supplier, one builder; barter or cash purchase) with its stage, who it waits for and its parties (decision 0037).
 *
 * Rules: live ones by default; «مال من» shows the agreements I own; an agreement is made from a need's liked offer, never here.
 * Never: shows another stage's work as the agreement's step.
 */
import { Link } from '../lib/router.tsx';
import { Badge, Empty, ErrorBox, MetaRow, PageHeader, Segmented, Skeleton, StatusPill, Tabs } from '../Components/ui.tsx';
import { AGREEMENT_KIND_LABEL, CASE_STATUS_LABEL, NAV_LABEL, STATUS_LABEL } from '../../../shared/glossary.ts';
import { showInstant } from '../../../shared/time.ts';
import { usePageData, useQueryState } from '../lib/page.ts';

interface Row { id: number; number: string; title: string; kind: string; stageKey: string; stageName: string; status: string; onHold: boolean; disputed: boolean; ownerName: string | null; since: string; partyNames: string | null }

export function Agreements(props: { status: string; mine: string }) {
  const [status, setStatus] = useQueryState('status', props.status);
  const [mine, setMine] = useQueryState('mine', props.mine);
  const q = usePageData<Row[]>();
  return (
    <div>
      <PageHeader title={NAV_LABEL.cases} />
      <Tabs tabs={[{ key: 'active', label: 'جاری' }, { key: 'ended', label: 'پایان‌یافته' }]} active={status} onChange={setStatus} />
      <div className="mb-3"><Segmented label="کدام" active={mine === '1' ? '1' : ''} onChange={setMine} options={[{ key: '', label: 'همه' }, { key: '1', label: 'مال من' }]} /></div>
      {q.loading && !q.data && <Skeleton />}
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.data && (q.data.length === 0
        ? <Empty icon="cases" title="توافقی نیست" text={status === 'active' ? 'توافق از پیشنهادی ساخته می‌شود که سازنده پسندیده؛ از صفحهٔ «نیازها».' : undefined}
          action={status === 'active' ? <Link to="/needs" className="text-brand">{NAV_LABEL.needs}</Link> : undefined} />
        : (
          <ul className="space-y-2">{q.data.map((a) => (
            <li key={a.id}>
              <Link to={`/agreements/${a.id}`} className="block rounded-card border border-line bg-surface p-3 shadow-sm hover:bg-sunken">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-medium">{a.title}</span>
                  {a.status === 'active' ? <Badge tone="brand">{a.stageName}</Badge> : <Badge>{CASE_STATUS_LABEL[a.status] ?? a.status}</Badge>}
                </div>
                <MetaRow className="mt-1" items={[
                  { icon: 'regNo', text: <bdi className="num">{a.number}</bdi> }, { icon: 'category', text: AGREEMENT_KIND_LABEL[a.kind] ?? a.kind },
                  !!a.partyNames && { icon: 'parties', text: a.partyNames }, !!a.ownerName && { icon: 'person', label: 'مسئول', text: a.ownerName },
                  { icon: 'when', label: 'در این مرحله از', text: showInstant(a.since) },
                ]} />
                {(a.onHold || a.disputed) && <div className="mt-1 flex gap-1">{a.onHold && <StatusPill status="onHold" label={STATUS_LABEL.onHold} />}{a.disputed && <StatusPill status="disputes" />}</div>}
              </Link>
            </li>))}</ul>
        ))}
    </div>
  );
}
