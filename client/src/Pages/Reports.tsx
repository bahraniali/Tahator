/**
 * The owner's one-screen dashboard (decision 0019): a greeting with what waits on this person, the pipeline of active cases,
 * three tiles (money in play by stage, what needs attention, obligations done) and the list of active cases.
 *
 * Rules: numbers only from the server; a «تهاتر | خرید نقدی» switch picks the pipeline, the big number and the list;
 *        a row that needs someone (proof to check, dispute) is the dark one; everything that can be acted on links to where it is done;
 *        money is short on screen and exact on long press and for screen readers; motion only plays once, on arrival.
 * Never: shows a made-up trend or a placeholder number; colors carry no meaning that the words and icons do not also say.
 */
import { Link } from '../lib/router.tsx';
import { useState } from 'react';
import { Empty, ErrorBox, Ring, Segmented, Skeleton, StatusPill } from '../Components/ui.tsx';
import { Icon, type IconName } from '../lib/icons.tsx';
import { useCountUp } from '../lib/motion.ts';
import { compactParts, compactToman, formatToman } from '../../../shared/money.ts';
import { BOARD_KIND_LABEL, CASE_STATUS_LABEL, NAV_LABEL, STATUS_LABEL } from '../../../shared/glossary.ts';
import { showDay } from '../../../shared/time.ts';
import { usePageData } from '../lib/page.ts';

interface ActiveCase { id: number; number: string; title: string; kind: string; stage: string; disputed: boolean; proofs: number }
interface Summary {
  today: string;
  waiting: { today?: number; requests?: number; review?: number };
  activeCases: ActiveCase[];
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
/** Tilt of the attention tags, so they read as a pile of notes rather than a table. */
const TILT = [-5, 4, -2, 6, -4];

function ShortMoney(props: { rials: number }) {
  return <span title={formatToman(props.rials)} aria-label={formatToman(props.rials)}>{compactToman(props.rials)}</span>;
}

/** The big number: counts up once, with its unit beside it; the exact amount for screen readers and on long press. */
function HeroMoney(props: { rials: number }) {
  const p = compactParts(props.rials);
  const v = useCountUp(p.value);
  return (
    <span title={formatToman(props.rials)} aria-label={formatToman(props.rials)} className="flex items-baseline gap-2">
      <span className="num-tab text-5xl font-black leading-none" aria-hidden="true">{new Intl.NumberFormat('fa-IR', { maximumFractionDigits: p.digits, minimumFractionDigits: 0 }).format(Number(v.toFixed(p.digits)))}</span>
      <span className="text-sm opacity-70" aria-hidden="true">{p.unit}</span>
    </span>
  );
}

/** Active cases as lanes by stage; each chip opens its case. Scrolls sideways inside itself on a phone. */
function Pipeline(props: { cases: ActiveCase[] }) {
  const stages = [...new Set(props.cases.map((c) => c.stage))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  return (
    <section className="pop rounded-card bg-surface p-4 ring-1 ring-line" aria-label="مسیر پرونده‌ها">
      <div className="relative -mx-1 overflow-x-auto px-1 pb-1">
        <ol className="flex gap-3">
          {stages.map((st) => (
            <li key={st} className="w-40 shrink-0">
              <p className="mb-2 flex items-center justify-between text-xs text-muted"><span>{STAGE[st] ?? st}</span><span className="num-tab">{n(props.cases.filter((c) => c.stage === st).length)}</span></p>
              <ul className="stagger space-y-2">
                {props.cases.filter((c) => c.stage === st).slice(0, 4).map((c) => (
                  <li key={c.id}>
                    <Link to={`/cases/${c.id}`} className={`press block rounded-ctl border-b-4 bg-sunken px-3 py-2 text-sm ${c.disputed ? 'border-bad' : c.proofs ? 'border-accent' : 'border-line'}`}>
                      <span className="block truncate font-bold">{c.title}</span>
                      <span className="num-tab text-xs text-muted">{c.number}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Sky tile: money in play and a bar per stage, growing from the bottom. */
function MoneyTile(props: { title: string; rials: number; rows: { stage: string; n: number }[]; to: string }) {
  const rows = [...props.rows].sort(byPipeline);
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <Link to={props.to} className="pop press flex flex-col gap-4 rounded-card bg-sky p-5">
      <span className="text-sm font-bold">{props.title}</span>
      <HeroMoney rials={props.rials} />
      {rows.length ? (
        <ul className="mt-auto flex h-28 items-end gap-2" aria-label="پرونده‌ها در هر مرحله">
          {rows.map((r, i) => (
            <li key={r.stage} className="flex h-full flex-1 flex-col items-center justify-end gap-1" aria-label={`${STAGE[r.stage] ?? r.stage}: ${n(r.n)}`}>
              <span className="num-tab text-xs font-bold">{n(r.n)}</span>
              <span className={`bar-grow w-full max-w-8 rounded-full ${r.stage === 'execution' ? 'bg-accent' : 'bg-ink'}`} style={{ height: `${Math.max(12, (r.n / max) * 100)}%`, animationDelay: `${i * 70}ms` }} />
              <span className="w-full truncate text-center text-[11px] leading-5 opacity-70" aria-hidden="true">{STAGE[r.stage] ?? r.stage}</span>
            </li>
          ))}
        </ul>
      ) : <span className="mt-auto text-sm opacity-70">پرونده فعالی نیست</span>}
    </Link>
  );
}

/** White tile: what needs someone now, as tilted tags that drop in; the fund's cash and our risk on a dark bar. */
function AttentionTile(props: { s: Summary; disputes: number }) {
  const { s } = props;
  type Tag = { key: string; icon: IconName; text: string; to?: string; tone: string };
  const all: (Tag | null)[] = [
    s.obligations.red ? { key: 'late', icon: 'late', text: `${n(s.obligations.red)} ${STATUS_LABEL.late}`, tone: 'bg-bad-soft text-bad' } : null,
    props.disputes ? { key: 'disputes', icon: 'disputes', text: `${n(props.disputes)} ${STATUS_LABEL.disputes}`, to: '/disputes', tone: 'bg-warn-soft text-warn' } : null,
    s.waiting.review ? { key: 'review', icon: 'review', text: `${n(s.waiting.review)} ${NAV_LABEL.review}`, to: '/inspect', tone: 'bg-lav text-ink' } : null,
    s.obligations.yellow ? { key: 'nearDue', icon: 'nearDue', text: `${n(s.obligations.yellow)} ${STATUS_LABEL.nearDue}`, tone: 'bg-warn-soft text-warn' } : null,
    s.liquidityQueue.count ? { key: 'liquidity', icon: 'liquidity', text: `${n(s.liquidityQueue.count)} ${NAV_LABEL.liquidity}`, to: '/liquidity', tone: 'bg-mint text-ink' } : null,
  ];
  const tags = all.filter((t): t is Tag => !!t);
  return (
    <div className="pop flex flex-col gap-4 rounded-card bg-surface p-5 ring-1 ring-line">
      <span className="text-sm font-bold">نیاز به توجه</span>
      {tags.length ? (
        <ul className="flex flex-wrap gap-2 py-1">
          {tags.map((t, i) => {
            const body = <><Icon of={t.icon} size="badge" />{t.text}</>;
            const cls = `inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-bold ${t.tone}`;
            const style = { rotate: `${TILT[i % TILT.length]}deg`, animationDelay: `${i * 90}ms` };
            return <li key={t.key} className="drop" style={style}>{t.to ? <Link to={t.to} className={`press ${cls}`}>{body}</Link> : <span className={cls}>{body}</span>}</li>;
          })}
        </ul>
      ) : <p className="flex items-center gap-2 text-sm text-ok"><Icon of="done" size="badge" />همه‌چیز طبق برنامه است</p>}
      <Link to="/investors" className="press mt-auto flex min-h-11 items-center justify-between gap-2 rounded-ctl bg-side px-4 py-2 text-sm text-on-side ring-1 ring-on-side/10">
        <span>نقد صندوق <b className="num-tab"><ShortMoney rials={s.platform.poolCashRials} /></b></span>
        <span className="opacity-70">ریسک ما <ShortMoney rials={s.platform.exposureRials} /></span>
      </Link>
    </div>
  );
}

/** Lavender tile: obligations done as a drawing ring, with the four counts beside it. */
function ObligationTile(props: { o: Summary['obligations'] }) {
  const o = props.o;
  const parts = [
    { key: 'done' as const, n: o.accepted },
    { key: 'onTrack' as const, n: o.green },
    { key: 'nearDue' as const, n: o.yellow },
    { key: 'late' as const, n: o.red },
  ];
  return (
    <div className="pop flex flex-col gap-3 rounded-card bg-lav p-5">
      <span className="text-sm font-bold">تعهدها</span>
      {o.total === 0 ? <span className="text-sm opacity-70">هنوز تعهدی نیست</span> : (
        <div className="flex items-center gap-4">
          <Ring done={o.accepted} total={o.total} label={STATUS_LABEL.done} />
          <ul className="flex-1 space-y-1.5 text-sm">
            {parts.map((p) => <li key={p.key} className="flex items-center justify-between gap-2"><StatusPill status={p.key} /><span className="num-tab font-bold">{n(p.n)}</span></li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Active cases, newest first; a case that waits on someone (proof to check or dispute) is the dark row. */
function CaseRows(props: { cases: ActiveCase[]; to: string }) {
  if (!props.cases.length) return <Empty icon="cases" title="پرونده فعالی نیست" />;
  return (
    <section aria-label="پرونده‌های فعال" className="space-y-2">
      <ul className="stagger space-y-2">
        {props.cases.slice(0, 8).map((c) => {
          const hot = c.disputed || c.proofs > 0;
          return (
            <li key={c.id}>
              <Link to={`/cases/${c.id}`} className={`slide press flex min-h-14 items-center gap-3 rounded-ctl px-4 py-2 ${hot ? 'bg-side text-on-side' : 'bg-surface ring-1 ring-line'}`}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{c.title}</span>
                  <span className="num-tab text-xs opacity-70">{c.number} · {STAGE[c.stage] ?? c.stage}</span>
                </span>
                {c.disputed ? <StatusPill status="disputes" /> : c.proofs ? <StatusPill status="waiting" label={`${n(c.proofs)} ${STATUS_LABEL.waiting}`} /> : null}
              </Link>
            </li>
          );
        })}
      </ul>
      {props.cases.length > 8 && <Link to={props.to} className="press flex min-h-11 items-center justify-center rounded-ctl text-sm font-bold text-brand">همه {n(props.cases.length)} پرونده</Link>}
    </section>
  );
}

export function Reports() {
  const q = usePageData<Summary>();
  const [kind, setKind] = useState<'barter' | 'purchase'>('barter');
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const s = q.data;
  const isBarter = kind === 'barter';
  const ofKind = (k: string) => (isBarter ? k !== 'purchase' : k === 'purchase');
  const cases = s.activeCases.filter((c) => ofKind(c.kind));
  const stages = s.casesByStage.filter((x) => ofKind(x.kind));
  const openDisputes = s.disputes.reduce((a, d) => a + d.n, 0);
  const board = isBarter ? '/board/barter' : '/board/purchase';
  const w = s.waiting;
  return (
    <div className="stagger space-y-4">
      <header className="pop space-y-1">
        <p className="flex items-center gap-2 text-xs text-muted"><span className="live-dot size-2 rounded-full bg-ok" aria-hidden="true" />{NAV_LABEL.dashboard} · {showDay(s.today)}</p>
        <h1 className="text-2xl font-black md:text-3xl">{w.today ? `امروز ${n(w.today)} کار منتظر شماست` : 'امروز کاری منتظر شما نیست'}</h1>
        {(w.review || w.requests) ? (
          <p className="flex flex-wrap gap-x-4 text-sm text-muted">
            {w.review ? <Link to="/inspect" className="underline-offset-4 hover:underline">{n(w.review)} مدرک برای تأیید</Link> : null}
            {w.requests ? <Link to="/requests" className="underline-offset-4 hover:underline">{n(w.requests)} درخواست تازه</Link> : null}
          </p>
        ) : null}
      </header>

      <Segmented label="نوع پرونده" active={kind} onChange={(k) => setKind(k as 'barter' | 'purchase')}
        options={[{ key: 'barter', label: BOARD_KIND_LABEL.barter! }, { key: 'purchase', label: BOARD_KIND_LABEL.purchase! }]} />

      {cases.length > 0 && <Pipeline key={`p-${kind}`} cases={cases} />}

      <div className="grid gap-3 md:grid-cols-3">
        <MoneyTile key={`m-${kind}`} title={isBarter ? 'معاملات جاری' : 'خرید نقدی'} rials={isBarter ? s.activeDealValueRials : s.purchases.valueRials} rows={stages} to={board} />
        <AttentionTile s={s} disputes={openDisputes} />
        <ObligationTile o={s.obligations} />
      </div>

      <CaseRows key={`c-${kind}`} cases={cases} to={board} />

      {s.casesClosed.length > 0 && <p className="text-xs text-muted">{s.casesClosed.map((x) => `${CASE_STATUS_LABEL[x.status] ?? x.status} ${n(x.n)}`).join(' · ')}</p>}
    </div>
  );
}
