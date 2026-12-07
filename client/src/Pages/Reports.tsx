/**
 * The owner's one-screen summary: active cases by stage, obligation health, disputes by step, money in play,
 * the platform's exposure and the liquidity queue — all computed now from records.
 *
 * Rules: numbers only from the server; each tile links to the page where the person can act.
 * Never: shows a made-up trend or a placeholder number.
 */
import { Link } from '../lib/router.tsx';
import { Card, ErrorBox, Money, PageHeader, Skeleton } from '../Components/ui.tsx';
import { NAV_LABEL } from '../../../shared/glossary.ts';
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

export function Reports() {
  const q = usePageData<Summary>();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const s = q.data;
  const barter = s.casesByStage.filter((x) => x.kind !== 'purchase');
  const purchase = s.casesByStage.filter((x) => x.kind === 'purchase');
  return (
    <div className="space-y-4">
      <PageHeader title={NAV_LABEL.dashboard} subtitle={showDay(s.today)} />
      <div className="grid gap-3 md:grid-cols-3">
        <Card title="ارزش معاملات در جریان"><p className="text-xl font-bold"><Money rials={s.activeDealValueRials} /></p></Card>
        <Card title="خرید نقدی"><p className="text-xl font-bold">{n(s.purchases.count)} معامله</p><p className="text-sm text-muted"><Money rials={s.purchases.valueRials} /></p></Card>
        <Card title="صف نقدشوندگی"><Link to="/liquidity" className="block"><p className="text-xl font-bold">{n(s.liquidityQueue.count)} درخواست</p><p className="text-sm text-muted"><Money rials={s.liquidityQueue.expectedRials} /></p></Link></Card>
      </div>
      <Card title="تعهدها">
        <div className="flex h-4 overflow-hidden rounded-full bg-sunken" role="img" aria-label={`${n(s.obligations.red)} قرمز، ${n(s.obligations.yellow)} زرد، ${n(s.obligations.green)} سبز`}>
          {(['red', 'yellow', 'green'] as const).map((k) => s.obligations.total ? <div key={k} className={k === 'red' ? 'bg-bad' : k === 'yellow' ? 'bg-warn' : 'bg-ok'} style={{ width: `${(s.obligations[k] / s.obligations.total) * 100}%` }} /> : null)}
        </div>
        <p className="mt-2 text-sm">{n(s.obligations.accepted)} از {n(s.obligations.total)} انجام شد، <span className="text-bad">{n(s.obligations.red)} دیرکرد یا رد</span>، <span className="text-warn">{n(s.obligations.yellow)} نزدیک مهلت</span></p>
      </Card>
      <div className="grid gap-3 md:grid-cols-2">
        <Card title="پرونده‌های تهاتر فعال">{barter.length ? <ul className="text-sm">{barter.map((x) => <li key={`${x.kind}${x.stage}`} className="flex justify-between"><span>{STAGE[x.stage] ?? x.stage}</span><span>{n(x.n)}</span></li>)}</ul> : <p className="text-sm text-muted">پرونده فعالی نیست.</p>}</Card>
        <Card title="پرونده‌های خرید فعال">{purchase.length ? <ul className="text-sm">{purchase.map((x) => <li key={x.stage} className="flex justify-between"><span>{STAGE[x.stage] ?? x.stage}</span><span>{n(x.n)}</span></li>)}</ul> : <p className="text-sm text-muted">پرونده فعالی نیست.</p>}</Card>
        <Card title="اختلاف‌های باز"><Link to="/disputes" className="block">{s.disputes.length ? <ul className="text-sm">{s.disputes.map((d) => <li key={d.step} className="flex justify-between"><span>گام {n(d.step)}: {d.name}</span><span>{n(d.n)}</span></li>)}</ul> : <p className="text-sm text-muted">اختلاف بازی نیست.</p>}</Link></Card>
        <Card title="مجموعه به‌عنوان واسط مالی"><Link to="/investors" className="block text-sm"><p>{n(s.platform.openPositions)} موقعیت باز، ریسک <Money rials={s.platform.exposureRials} /></p><p>نقد صندوق <Money rials={s.platform.poolCashRials} /></p></Link></Card>
      </div>
      {s.casesClosed.length > 0 && <Card title="پرونده‌های پایان‌یافته"><p className="text-sm">{s.casesClosed.map((x) => `${x.status === 'closed' ? 'بسته' : x.status === 'rejected' ? 'رد' : 'فسخ'}: ${n(x.n)}`).join('، ')}</p></Card>}
    </div>
  );
}
