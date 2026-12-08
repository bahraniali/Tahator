/**
 * The owner's one-screen summary: active cases by stage, obligation health, disputes by step, money in play,
 * the platform's exposure and the liquidity queue — all computed now from records.
 *
 * Rules: numbers only from the server; a «تهاتر | خرید نقدی» switch picks the big number and the stage list; the ring is obligations done;
 *        the bento row is what needs action (late work, disputes, our risk, cash-out requests);
 *        a tile links to the page where the person can act, when there is one; money is short on the card and exact on long press.
 * Never: shows a made-up trend or a placeholder number.
 */
import { Link } from '../lib/router.tsx';
import { useState } from 'react';
import { Card, Empty, ErrorBox, Ring, Segmented, Skeleton, StatCard, StatusPill } from '../Components/ui.tsx';
import { useCountUp } from '../lib/motion.ts';
import { compactParts, compactToman, formatToman } from '../../../shared/money.ts';
import { BOARD_KIND_LABEL, CASE_STATUS_LABEL, NAV_LABEL, STATUS_LABEL } from '../../../shared/glossary.ts';
import { showDay } from '../../../shared/time.ts';
import { usePageData } from '../lib/page.ts';
import { href } from '../lib/api.ts';
import { Icon } from '../lib/icons.tsx';
import { can, useMe } from '../main.tsx';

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
  lateTodos?: { count: number; people: { name: string; n: number }[] };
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

/** The big number at the top: counts up once, with its unit beside it; the exact amount for screen readers and on long press. */
function HeroMoney(props: { rials: number }) {
  const p = compactParts(props.rials);
  const v = useCountUp(p.value);
  return (
    <span title={formatToman(props.rials)} aria-label={formatToman(props.rials)} className="flex flex-col">
      <span className="num-tab text-5xl font-black leading-none text-brand" aria-hidden="true">{new Intl.NumberFormat('fa-IR', { maximumFractionDigits: p.digits, minimumFractionDigits: 0 }).format(Number(v.toFixed(p.digits)))}</span>
      <span className="mt-2 text-sm text-muted" aria-hidden="true">{p.unit}</span>
    </span>
  );
}

export function Reports() {
  const q = usePageData<Summary>();
  const [kind, setKind] = useState<'barter' | 'purchase'>('barter');
  const me = useMe();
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
  const isBarter = kind === 'barter';
  return (
    <div className="stagger space-y-3">
      <header className="pop flex items-center justify-between">
        <h1 className="text-2xl font-black">{NAV_LABEL.dashboard}</h1>
        <span className="flex items-center gap-2 text-xs text-muted"><span className="live-dot size-2 rounded-full bg-ok" aria-hidden="true" />{showDay(s.today)}</span>
      </header>

      <Segmented label="نوع پرونده" active={kind} onChange={(k) => setKind(k as 'barter' | 'purchase')}
        options={[{ key: 'barter', label: BOARD_KIND_LABEL.barter! }, { key: 'purchase', label: BOARD_KIND_LABEL.purchase! }]} />

      <Link to={isBarter ? '/board/barter' : '/board/purchase'} className="pop press flex items-center justify-between gap-3 rounded-card border border-line bg-surface p-5">
        <span className="flex flex-col gap-2">
          <span className="text-sm text-muted">{isBarter ? 'معاملات جاری' : 'خرید نقدی'}</span>
          <HeroMoney key={kind} rials={isBarter ? s.activeDealValueRials : s.purchases.valueRials} />
        </span>
        <Ring done={o.accepted} total={o.total} label={STATUS_LABEL.done} />
      </Link>

      <div className="stagger grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard icon="late" tone={o.red ? 'bad' : 'ok'} label={STATUS_LABEL.late} value={n(o.red)} sub={`${n(o.yellow)} ${STATUS_LABEL.nearDue}`} />
        <StatCard icon="disputes" tone={openDisputes ? 'warn' : 'ok'} label={NAV_LABEL.disputes} value={n(openDisputes)} to="/disputes" />
        <StatCard icon="investors" label="ریسک ما" small value={<ShortMoney rials={s.platform.exposureRials} />} sub={<>نقد صندوق <ShortMoney rials={s.platform.poolCashRials} /></>} to="/investors" />
        <StatCard icon="liquidity" label={NAV_LABEL.liquidity} value={n(s.liquidityQueue.count)} sub={<ShortMoney rials={s.liquidityQueue.expectedRials} />} to="/liquidity" />
      </div>

      {!!s.lateTodos?.count && (
        <Card title="کارهای عقب‌افتاده">
          <Link to="/today?view=team" className="block space-y-1 text-sm">
            {s.lateTodos.people.map((p) => <div key={p.name} className="flex min-h-8 items-center justify-between"><span>{p.name}</span><span className="num-tab font-bold text-bad">{n(p.n)}</span></div>)}
          </Link>
        </Card>
      )}

      <Card title="تعهدها">
        {o.total === 0 ? <Empty icon="open" title="هنوز تعهدی نیست" /> : (
          <>
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-sunken" role="img" aria-label={parts.map((p) => `${STATUS_LABEL[p.key]} ${n(p.n)}`).join('، ')}>
              {parts.map((p) => p.n ? <div key={p.key} className={p.bar} style={{ width: `${(p.n / o.total) * 100}%` }} /> : null)}
            </div>
            <ul className="mt-3 grid grid-cols-2 gap-2 text-sm">
              {parts.map((p) => (
                <li key={p.key} className="flex items-center justify-between gap-2"><StatusPill status={p.key} /><span className="num-tab font-bold">{n(p.n)}</span></li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <Card title={isBarter ? 'پرونده‌های تهاتر' : 'پرونده‌های خرید'}><StageList rows={isBarter ? barter : purchase} to={isBarter ? '/board/barter' : '/board/purchase'} /></Card>
      {openDisputes > 0 && (
        <Card title={NAV_LABEL.disputes}>
          <Link to="/disputes" className="block space-y-1 text-sm">
            {s.disputes.map((d) => <div key={d.step} className="flex justify-between"><span>گام {n(d.step)}: {d.name}</span><span className="num-tab">{n(d.n)}</span></div>)}
          </Link>
        </Card>
      )}
      <a href={href('reports.export', { kind: 'all' })} download className="press flex min-h-11 items-center justify-center gap-2 rounded-ctl border border-line bg-surface text-sm font-medium">
        <Icon of="excel" />خروجی اکسل (پرونده‌ها، تعهدها، کارها{can(me, 'ledger.read') ? '، حساب‌ها' : ''})
      </a>
      {s.casesClosed.length > 0 && <p className="text-xs text-muted">{s.casesClosed.map((x) => `${CASE_STATUS_LABEL[x.status] ?? x.status} ${n(x.n)}`).join(' · ')}</p>}
    </div>
  );
}
