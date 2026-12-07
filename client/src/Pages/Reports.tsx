/**
 * The owner's one-screen summary: active cases by stage, obligation health, disputes by step, money in play,
 * the platform's exposure and the liquidity queue — all computed now from records.
 *
 * Rules: numbers only from the server; the first row is what needs action (late work, disputes, our risk, cash-out requests);
 *        a tile links to the page where the person can act, when there is one; money is short on the card and exact on long press.
 * Never: shows a made-up trend or a placeholder number.
 */
import { Link } from '../lib/router.tsx';
import { Card, Empty, ErrorBox, PageHeader, Skeleton, StatCard, StatusPill } from '../Components/ui.tsx';
import { compactToman, formatToman } from '../../../shared/money.ts';
import { NAV_LABEL, STATUS_LABEL } from '../../../shared/glossary.ts';
import { showDay } from '../../../shared/time.ts';
import { usePageData } from '../lib/page.ts';

interface Summary {
  today: string;
  casesByStage: { kind: string; stage: string; n: number }[];
  casesClosed: { status: string; n: number }[];
  obligations: { green: number; yellow: number; red: number; accepted: number; total: number };
  disputes: { step: number; n: number; name: string }[];
  activeDealValueRials: number;
  purchases: { count: number; valueRials: number };
  platform: { openPositions: number; exposureRials: number; poolCashRials: number };
  liquidityQueue: { count: number; expectedRials: number };
}
const STAGE: Record<string, string> = { intake: 'ورودی', screening: 'ارزیابی اولیه', qualification: 'اعتبارسنجی', structuring: 'ساختاردهی', committee: 'کمیته ریسک', contract: 'قرارداد', execution: 'اجرا و پایش', handover: 'تحویل', settlement: 'تسویه', rfq: 'استعلام', award: 'انتخاب تأمین‌کننده' };
const n = (x: number) => x.toLocaleString('fa-IR');

const ORDER = ['intake', 'screening', 'qualification', 'structuring', 'committee', 'rfq', 'award', 'contract', 'execution', 'handover', 'settlement'];
const byPipeline = (a: { stage: string }, b: { stage: string }) => ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage);

/** Money that fits a phone card: short form on screen, the exact figure for screen readers and on long press. */
function ShortMoney(props: { rials: number }) {
  return <span title={formatToman(props.rials)} aria-label={formatToman(props.rials)}>{compactToman(props.rials)}</span>;
}

function StageList(props: { rows: { stage: string; n: number }[]; to: string }) {
  const max = Math.max(1, ...props.rows.map((r) => r.n));
  if (!props.rows.length) return <Empty icon="cases" title="پرونده فعالی نیست" />;
  return (
    <Link to={props.to} className="block space-y-2">
      {[...props.rows].sort(byPipeline).map((x) => (
        <div key={x.stage} className="text-sm">
          <div className="flex justify-between"><span>{STAGE[x.stage] ?? x.stage}</span><span className="num-tab font-medium">{n(x.n)}</span></div>
          <div className="mt-1 h-1.5 rounded-full bg-sunken"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${(x.n / max) * 100}%` }} /></div>
        </div>
      ))}
    </Link>
  );
}

export function Reports() {
  const q = usePageData<Summary>();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const s = q.data;
  const barter = s.casesByStage.filter((x) => x.kind !== 'purchase');
  const purchase = s.casesByStage.filter((x) => x.kind === 'purchase');
  const openDisputes = s.disputes.reduce((a, d) => a + d.n, 0);
  const o = s.obligations;
  const parts = [
    { key: 'done' as const, n: o.accepted, bar: 'bg-ok' },
    { key: 'onTrack' as const, n: o.green, bar: 'bg-ok-soft' },
    { key: 'nearDue' as const, n: o.yellow, bar: 'bg-warn' },
    { key: 'late' as const, n: o.red, bar: 'bg-bad' },
  ];
  return (
    <div className="space-y-4">
      <PageHeader title={NAV_LABEL.dashboard} subtitle={showDay(s.today)} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard icon="late" tone={o.red ? 'bad' : 'ok'} label={STATUS_LABEL.late} value={n(o.red)} sub={`${n(o.yellow)} ${STATUS_LABEL.nearDue}`} />
        <StatCard icon="disputes" tone={openDisputes ? 'warn' : 'ok'} label="اختلاف باز" value={n(openDisputes)} to="/disputes" />
        <StatCard icon="investors" label="ریسک ما" value={<ShortMoney rials={s.platform.exposureRials} />} sub={<>نقد صندوق <ShortMoney rials={s.platform.poolCashRials} /></>} to="/investors" />
        <StatCard icon="liquidity" label={NAV_LABEL.liquidity} value={n(s.liquidityQueue.count)} sub={<ShortMoney rials={s.liquidityQueue.expectedRials} />} to="/liquidity" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <StatCard icon="cases" label="معاملات جاری" value={<ShortMoney rials={s.activeDealValueRials} />} to="/board/barter" />
        <StatCard icon="kindPayment" label="خرید نقدی" value={n(s.purchases.count)} sub={<ShortMoney rials={s.purchases.valueRials} />} to="/board/purchase" />
      </div>

      <Card title="تعهدها">
        {o.total === 0 ? <Empty icon="open" title="هنوز تعهدی نیست" /> : (
          <>
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-sunken" role="img" aria-label={parts.map((p) => `${STATUS_LABEL[p.key]} ${n(p.n)}`).join('، ')}>
              {parts.map((p) => p.n ? <div key={p.key} className={p.bar} style={{ width: `${(p.n / o.total) * 100}%` }} /> : null)}
            </div>
            <ul className="mt-3 grid grid-cols-2 gap-2 text-sm">
              {parts.map((p) => (
                <li key={p.key} className="flex items-center justify-between gap-2"><StatusPill status={p.key} /><span className="num-tab font-medium">{n(p.n)}</span></li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        <Card title="پرونده‌های تهاتر"><StageList rows={barter} to="/board/barter" /></Card>
        <Card title="پرونده‌های خرید"><StageList rows={purchase} to="/board/purchase" /></Card>
      </div>
      {openDisputes > 0 && (
        <Card title={NAV_LABEL.disputes}>
          <Link to="/disputes" className="block space-y-1 text-sm">
            {s.disputes.map((d) => <div key={d.step} className="flex justify-between"><span>گام {n(d.step)}: {d.name}</span><span className="num-tab">{n(d.n)}</span></div>)}
          </Link>
        </Card>
      )}
      {s.casesClosed.length > 0 && <p className="text-xs text-muted">پایان‌یافته: {s.casesClosed.map((x) => `${x.status === 'closed' ? 'بسته' : x.status === 'rejected' ? 'رد' : 'فسخ'} ${n(x.n)}`).join(' · ')}</p>}
    </div>
  );
}
