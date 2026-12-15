/**
 * «درخواست‌ها» → «در جریان» and «بسته»: every item (need) of every request, each with the one next step it waits for (decision 0037);
 * the three tabs of «درخواست‌ها» (decision 0043) live here; a new request starts in the request wizard.
 *
 * Rules: the step label comes from the server (needStep); «مال من» shows the items whose owner I am; the list is the place to start the day after «کارهای من».
 * Never: decides an item's step here; shows a closed item as open.
 */
import { Link, navigate } from '../lib/router.tsx';
import { Badge, Button, Empty, ErrorBox, MetaRow, Money, PageHeader, Segmented, Skeleton } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { NAV_LABEL, NEED_STATUS_LABEL, REQUEST_STATUS_LABEL } from '../../../shared/glossary.ts';
import { usePageData, useQueryState } from '../lib/page.ts';

export interface NeedRow {
  id: number; title: string; status: string; mode: string | null; quantity: string | null; estValueRials: number | null; builderPartyId: number; builderName: string;
  projectId: number | null; projectName: string | null; ownerUserId: number | null; ownerName: string | null; agreementId: number | null; agreementNumber: string | null;
  asked: number; current: number; unsent: number; waiting: number; liked: number; step: string; stepLabel: string;
}

const WAITING = new Set(['waiting_offers', 'waiting_builder', 'in_agreement', 'done', 'dropped']);

/** The three tabs of «درخواست‌ها»: waiting for review (requests), in progress and closed (items). */
export function RequestTabs(props: { active: 'new' | 'open' | 'closed' }) {
  return (
    <div className="mb-3">
      <Segmented label="وضعیت درخواست‌ها" active={props.active} options={[
        { key: 'new', label: REQUEST_STATUS_LABEL.new!, to: '/requests' }, { key: 'open', label: REQUEST_STATUS_LABEL.in_case!, to: '/needs' }, { key: 'closed', label: REQUEST_STATUS_LABEL.closed!, to: '/needs?status=closed' },
      ]} />
    </div>
  );
}

export function Needs(props: { status: string; mine: string }) {
  const me = useMe();
  const status = props.status === 'closed' ? 'closed' : 'open';
  const [mine, setMine] = useQueryState('mine', props.mine);
  const q = usePageData<NeedRow[]>();
  return (
    <div>
      <PageHeader title={NAV_LABEL.needs}
        actions={can(me, 'requests.write') ? <Link to="/requests/new" className="press flex min-h-11 items-center gap-1 rounded-ctl bg-brand px-4 font-bold text-on-brand">+ درخواست تازه</Link> : undefined} />
      <RequestTabs active={status} />
      <div className="mb-3"><Segmented label="کدام" active={mine === '1' ? '1' : ''} onChange={setMine} options={[{ key: '', label: 'همه' }, { key: '1', label: 'مال من' }]} /></div>
      {q.loading && !q.data && <Skeleton />}
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.data && (q.data.length === 0
        ? <Empty icon="needs" title={status === 'open' ? 'قلمی در جریان نیست' : 'قلم بسته‌ای نیست'} text={status === 'open' ? 'درخواست‌های «تازه» را بپذیرید یا خودتان درخواست ثبت کنید.' : undefined} action={status === 'open' && can(me, 'requests.write') ? <Button icon="add" onClick={() => navigate('/requests/new')}>درخواست تازه</Button> : undefined} />
        : <ul className="space-y-2">{q.data.map((n) => <NeedCard key={n.id} n={n} />)}</ul>)}
    </div>
  );
}

function NeedCard(props: { n: NeedRow }) {
  const { n } = props;
  return (
    <li>
      <Link to={`/needs/${n.id}`} className="block rounded-card border border-line bg-surface p-3 shadow-sm hover:bg-sunken">
        <div className="flex items-start justify-between gap-2">
          <span className="font-medium">{n.title}</span>
          {n.status !== 'open' ? <Badge>{NEED_STATUS_LABEL[n.status] ?? n.status}</Badge> : <Badge tone={WAITING.has(n.step) ? 'neutral' : 'brand'}>{n.stepLabel}</Badge>}
        </div>
        <MetaRow className="mt-1" items={[
          { icon: 'builder', label: 'سازنده', text: n.builderName },
          !!n.projectName && { icon: 'projects', label: 'پروژه', text: n.projectName },
          n.current > 0 && { icon: 'prices', label: 'پیشنهاد', text: n.current.toLocaleString('fa-IR') },
          n.estValueRials != null && { icon: 'value', label: 'ارزش تقریبی', text: <Money rials={n.estValueRials} /> },
          !!n.ownerName && { icon: 'person', label: 'مسئول', text: n.ownerName },
        ]} />
      </Link>
    </li>
  );
}
