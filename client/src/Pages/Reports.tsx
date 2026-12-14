/**
 * The owner's one-screen summary: the work before an agreement (requests, needs by step, stuck needs), active cases by stage,
 * obligation health, disputes by step, money in play, the platform's exposure and the liquidity queue — all computed now from records.
 * Before the first agreement the pre-agreement card leads and zero tiles are hidden; with nothing at all, a three-step start guide shows.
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
import { AGREEMENT_STAGE_LABEL, BOARD_KIND_LABEL, CASE_STATUS_LABEL, NAV_LABEL, STATUS_LABEL } from '../../../shared/glossary.ts';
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
  before: {
    newRequests: { n: number; oldestDays: number };
    funnel: { pricing: number; builder: number; ready: number };
    openNeeds: number;
    stuck: { id: number; title: string; stepLabel: string; ownerName: string | null; builderName: string; days: number }[];
  };
}
const n = (x: number) => x.toLocaleString('fa-IR');

const ORDER = Object.keys(AGREEMENT_STAGE_LABEL);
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
          <div className="flex justify-between"><span>{AGREEMENT_STAGE_LABEL[x.stage] ?? 'مرحلهٔ دیگر'}</span><span className="num-tab font-medium">{n(x.n)}</span></div>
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

/** The work before an agreement, as a funnel from a new request to an agreement, and the needs that have not moved for a week. */
function BeforeAgreement(props: { b: Summary['before']; inAgreement: number }) {
  const b = props.b;
  const rows = [
    { key: 'requests', label: 'درخواست تازه، منتظر بررسی', n: b.newRequests.n, to: '/requests', sub: b.newRequests.n && b.newRequests.oldestDays ? `قدیمی‌ترین ${n(b.newRequests.oldestDays)} روز` : '' },
    { key: 'pricing', label: 'در قیمت‌گیری', n: b.funnel.pricing, to: '/needs', sub: '' },
    { key: 'builder', label: 'نزد سازنده', n: b.funnel.builder, to: '/needs', sub: '' },
    { key: 'ready', label: 'آمادهٔ توافق', n: b.funnel.ready, to: '/needs', sub: '' },
    { key: 'agreements', label: 'در توافق', n: props.inAgreement, to: '/agreements', sub: '' },
  ];
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <Card title="پیش از توافق">
      <ul className="space-y-1">
        {rows.map((r) => (
          <li key={r.key}>
            <Link to={r.to} className="press block min-h-11 rounded-ctl py-1 text-sm">
              <span className="flex justify-between gap-2"><span>{r.label}{r.sub && <span className="ms-2 text-xs text-muted">{r.sub}</span>}</span><span className="num-tab font-bold">{n(r.n)}</span></span>
              <span className="mt-1 block h-1.5 rounded-full bg-sunken"><span className="block h-1.5 rounded-full bg-brand" style={{ width: `${(r.n / max) * 100}%` }} /></span>
            </Link>
          </li>
        ))}
      </ul>
      {b.stuck.length > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="mb-1 flex items-center gap-1 text-sm font-semibold text-warn"><Icon of="waiting" />یک هفته بی‌حرکت</p>
          <ul className="space-y-1">
            {b.stuck.map((x) => (
              <li key={x.id}>
                <Link to={`/needs/${x.id}`} className="press flex min-h-11 items-center justify-between gap-2 rounded-ctl text-sm">
                  <span className="min-w-0"><span className="block truncate font-medium">{x.title}</span><span className="block truncate text-xs text-muted">{x.stepLabel} · {x.ownerName ?? 'بی‌مسئول'}</span></span>
                  <span className="num-tab shrink-0 text-xs font-bold text-warn">{n(x.days)} روز</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/** With nothing recorded yet: the three steps to the first agreement, each a link to where it is done. */
function FirstSteps() {
  const steps = [
    { to: '/parties', title: 'طرف‌ها را ثبت کنید', text: 'سازنده‌ها و تأمین‌کننده‌ها' },
    { to: '/requests/new', title: 'درخواست ثبت کنید', text: 'نیاز سازنده به کالا یا خدمت' },
    { to: '/needs', title: 'قیمت بگیرید و توافق بسازید', text: 'پیشنهادها را برای سازنده بفرستید' },
  ];
  return (
    <Card title="شروع کار">
      <ol className="space-y-2">
        {steps.map((x, i) => (
          <li key={x.to}>
            <Link to={x.to} className="press flex min-h-14 items-center gap-3 rounded-card border border-line p-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft font-bold text-brand">{n(i + 1)}</span>
              <span><span className="block font-semibold">{x.title}</span><span className="block text-xs text-muted">{x.text}</span></span>
            </Link>
          </li>
        ))}
      </ol>
    </Card>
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
  const inAgreement = s.casesByStage.reduce((a, x) => a + x.n, 0);
  const started = inAgreement > 0 || o.total > 0 || s.activeDealValueRials > 0 || s.purchases.count > 0;
  const before = s.before;
  const empty = !started && !before.newRequests.n && !before.openNeeds;
  const tiles = [
    { show: o.red + o.yellow > 0, el: <StatCard key="late" icon="late" tone={o.red ? 'bad' : 'ok'} label={STATUS_LABEL.late} value={n(o.red)} sub={`${n(o.yellow)} ${STATUS_LABEL.nearDue}`} /> },
    { show: openDisputes > 0, el: <StatCard key="disputes" icon="disputes" tone={openDisputes ? 'warn' : 'ok'} label={NAV_LABEL.disputes} value={n(openDisputes)} to="/disputes" /> },
    { show: s.platform.exposureRials > 0 || s.platform.poolCashRials > 0, el: <StatCard key="risk" icon="investors" label="ریسک ما" small value={<ShortMoney rials={s.platform.exposureRials} />} sub={<>نقد صندوق <ShortMoney rials={s.platform.poolCashRials} /></>} to="/investors" /> },
    { show: s.liquidityQueue.count > 0, el: <StatCard key="liquidity" icon="liquidity" label={NAV_LABEL.liquidity} value={n(s.liquidityQueue.count)} sub={<ShortMoney rials={s.liquidityQueue.expectedRials} />} to="/liquidity" /> },
  ].filter((t) => started || t.show);
  return (
    <div className="stagger space-y-3">
      <header className="pop flex items-center justify-between">
        <h1 className="text-2xl font-black">{NAV_LABEL.dashboard}</h1>
        <span className="flex items-center gap-2 text-xs text-muted"><span className="live-dot size-2 rounded-full bg-ok" aria-hidden="true" />{showDay(s.today)}</span>
      </header>

      {empty && <FirstSteps />}
      {!started && !empty && <BeforeAgreement b={before} inAgreement={inAgreement} />}

      {started && <>
      <Segmented label="نوع پرونده" active={kind} onChange={(k) => setKind(k as 'barter' | 'purchase')}
        options={[{ key: 'barter', label: BOARD_KIND_LABEL.barter! }, { key: 'purchase', label: BOARD_KIND_LABEL.purchase! }]} />

      <Link to="/agreements" className="pop press flex items-center justify-between gap-3 rounded-card border border-line bg-surface p-5">
        <span className="flex flex-col gap-2">
          <span className="text-sm text-muted">{isBarter ? 'معاملات جاری' : 'خرید نقدی'}</span>
          <HeroMoney key={kind} rials={isBarter ? s.activeDealValueRials : s.purchases.valueRials} />
        </span>
        <Ring done={o.accepted} total={o.total} label={STATUS_LABEL.done} />
      </Link>

      </>}

      {tiles.length > 0 && <div className="stagger grid grid-cols-2 gap-3 md:grid-cols-4">{tiles.map((t) => t.el)}</div>}
      {started && <BeforeAgreement b={before} inAgreement={inAgreement} />}

      {!!s.lateTodos?.count && (
        <Card title="کارهای عقب‌افتاده">
          <Link to="/today?view=team" className="block space-y-1 text-sm">
            {s.lateTodos.people.map((p) => <div key={p.name} className="flex min-h-8 items-center justify-between"><span>{p.name}</span><span className="num-tab font-bold text-bad">{n(p.n)}</span></div>)}
          </Link>
        </Card>
      )}

      {started && <Card title="تعهدها">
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
      </Card>}

      {started && <Card title={isBarter ? 'توافق‌های تهاتری' : 'خریدهای نقدی'}><StageList rows={isBarter ? barter : purchase} to="/agreements" /></Card>}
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
