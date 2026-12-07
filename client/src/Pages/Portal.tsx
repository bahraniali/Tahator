/**
 * The party portal (builder, supplier, investor, buyer): my cases and where they stand, what I must deliver (with «send proof»),
 * my shares and liquidity requests, invitations to quote, a new request, messages, and «download all my data».
 *
 * Rules: the server filters everything by my party; the case page shows stage names, my legs, the signed contract and my obligations;
 * a proof can be sent from the phone camera, offline too.
 * Never: shows staff tasks, other parties' terms or internal notes.
 */
import { useState } from 'react';
import { get, href, post } from '../lib/api.ts';
import { Link } from '../lib/router.tsx';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, Field, FormError, Input, Money, MoneyInput, PageHeader, Select, Skeleton, Textarea, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { ObligationCard, type Obligation } from '../Components/Obligation.tsx';
import { useMe } from '../main.tsx';
import { DIRECTION_LABEL, HEALTH_LABEL, LEG_KIND_LABEL, LIQUIDITY_STATUS_LABEL, SIDE_LABEL, URGENCY_LABEL, ASSET_KIND_LABEL } from '../../../shared/glossary.ts';
import { showDay, showInstant } from '../../../shared/time.ts';

interface Home {
  party: { id: number; name: string };
  score: { tier: string; validUntil: string } | null;
  cases: { id: number; number: string; title: string; side: string; status: string; disputed: boolean; stageName: string; stageIndex: number; stageCount: number }[];
  todo: { id: number; caseId: number; caseNumber: string; title: string; dueDay: string; state: string; paused: boolean; health: 'green' | 'yellow' | 'red'; evidenceHint: string | null }[];
  shares: { id: number; assetTitle: string; assetKind: string; shareBp: number; releasedBp: number; status: string; caseId: number | null; liquidityStatus: string | null }[];
  requests: { id: number; direction: string; category: string; title: string; status: string; caseId: number | null; createdAt: string }[];
  rfqs: { id: number; title: string; needByDay: string | null; status: string; quoted: number }[];
  liquidity: { id: number; expectedRials: number; method: string; status: string; offerRials: number | null }[];
  notifications: { id: number; title: string; body: string; link: string | null; createdAt: string }[];
}
const pct = (bp: number) => `${(bp / 100).toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪`;
const TONE = { green: 'ok', yellow: 'warn', red: 'bad' } as const;

export function PortalHome() {
  const q = useLoad(() => get<Home>('portal.home'));
  const [reqOpen, setReqOpen] = useState(false);
  const [quoteFor, setQuoteFor] = useState<number | null>(null);
  const toast = useToast();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const h = q.data;
  const askCash = async (shareId: number) => {
    try { await post('liquidity.request', {}, { shareId }); toast({ tone: 'ok', text: 'درخواست نقدشوندگی ثبت شد؛ کارگزار پیشنهاد می‌دهد.' }); q.reload(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title={h.party.name} subtitle={h.score ? `رتبه اعتبارسنجی ${h.score.tier} — معتبر تا ${showDay(h.score.validUntil)}` : 'هنوز اعتبارسنجی نشده‌اید.'}
        actions={<><Button onClick={() => setReqOpen(true)}>درخواست تازه</Button><a className="inline-flex min-h-11 items-center px-2 text-sm text-brand" href={href('portal.export')} download>دریافت همه داده‌های من</a></>} />
      {h.todo.length > 0 && (
        <Card title="کارهایی که باید انجام دهید">
          <ul className="space-y-2">
            {h.todo.map((t) => (
              <li key={t.id}><Link to={`/portal/cases/${t.caseId}`} className="block rounded-lg border border-line p-2 hover:bg-sunken">
                <div className="flex flex-wrap justify-between gap-2"><span>{t.title}</span><Badge tone={t.paused ? 'bad' : TONE[t.health]}>{t.paused ? 'در اختلاف' : t.state === 'rejected' ? 'رد شد؛ دوباره بفرستید' : HEALTH_LABEL[t.health]}</Badge></div>
                <p className="text-xs text-muted">{t.caseNumber}، مهلت {showDay(t.dueDay)}{t.evidenceHint ? `، مدرک: ${t.evidenceHint}` : ''}</p>
              </Link></li>
            ))}
          </ul>
        </Card>
      )}
      {h.rfqs.length > 0 && (
        <Card title="دعوت به پیشنهاد قیمت">
          <ul className="space-y-2 text-sm">{h.rfqs.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2"><span>{r.title}{r.needByDay ? ` — تا ${showDay(r.needByDay)}` : ''}</span><Button variant={r.quoted ? 'secondary' : 'primary'} onClick={() => setQuoteFor(r.id)}>{r.quoted ? 'تغییر پیشنهاد' : 'دادن پیشنهاد'}</Button></li>)}</ul>
        </Card>
      )}
      <Card title="پرونده‌های من">
        {h.cases.length === 0 ? <Empty title="پرونده‌ای ندارید" text="با «درخواست تازه» بگویید چه کالا یا خدمتی می‌دهید یا لازم دارید." /> : (
          <ul className="space-y-2">
            {h.cases.map((c) => (
              <li key={c.id}><Link to={`/portal/cases/${c.id}`} className="block rounded-lg border border-line p-3 hover:bg-sunken">
                <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{c.title}</span><span className="flex gap-1">{c.disputed && <Badge tone="bad">در اختلاف</Badge>}<Badge>{SIDE_LABEL[c.side] ?? c.side}</Badge></span></div>
                <p className="text-sm text-muted">{c.number}، {c.status === 'active' ? `مرحله ${(c.stageIndex + 1).toLocaleString('fa-IR')} از ${c.stageCount.toLocaleString('fa-IR')}: ${c.stageName}` : c.status === 'closed' ? 'به پایان رسید' : 'متوقف شد'}</p>
                <div className="mt-2 h-1.5 rounded-full bg-sunken"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${c.status === 'closed' ? 100 : ((c.stageIndex + 1) / c.stageCount) * 100}%` }} /></div>
              </Link></li>
            ))}
          </ul>
        )}
      </Card>
      {h.shares.length > 0 && (
        <Card title="سهم‌های ملک من">
          <ul className="space-y-2 text-sm">
            {h.shares.map((s) => (
              <li key={s.id} className="rounded-lg border border-line p-2">
                <div className="flex flex-wrap justify-between gap-2"><span>{pct(s.shareBp)} از {s.assetTitle} ({ASSET_KIND_LABEL[s.assetKind]})</span><Badge tone={s.status === 'final' ? 'ok' : s.status === 'blocked' ? 'bad' : 'neutral'}>{s.status === 'final' ? 'قطعی' : s.status === 'blocked' ? 'در اختلاف' : 'موقت'}</Badge></div>
                <p className="text-xs text-muted">آزادشده به نسبت تحویل شما: {pct(s.releasedBp)}</p>
                {s.liquidityStatus ? <Badge tone="warn">نقدشوندگی: {LIQUIDITY_STATUS_LABEL[s.liquidityStatus]}</Badge> : s.status !== 'blocked' && <Button className="mt-1" variant="ghost" onClick={() => askCash(s.id)}>نقد لازم دارم</Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {h.liquidity.some((l) => l.status === 'offered') && (
        <Card title="پیشنهادهای نقدشوندگی">
          <ul className="text-sm">{h.liquidity.filter((l) => l.status === 'offered').map((l) => <li key={l.id}>پیشنهاد <Money rials={l.offerRials} /> برای سهمی به ارزش <Money rials={l.expectedRials} />؛ برای قبول با کارگزار تماس بگیرید.</li>)}</ul>
        </Card>
      )}
      {h.requests.length > 0 && (
        <Card title="درخواست‌های من"><ul className="space-y-1 text-sm">{h.requests.map((r) => <li key={r.id} className="flex flex-wrap justify-between gap-2"><span>{r.title}، {DIRECTION_LABEL[r.direction]}</span><Badge tone={r.status === 'new' ? 'warn' : 'ok'}>{r.status === 'new' ? 'در صف بررسی' : r.status === 'in_case' ? 'پرونده شد' : 'بسته'}</Badge></li>)}</ul></Card>
      )}
      {h.notifications.length > 0 && (
        <Card title="پیام‌ها"><ul className="space-y-2 text-sm">{h.notifications.map((n) => <li key={n.id}><p className="font-medium">{n.title}</p><p className="text-muted">{n.body}</p><p className="text-xs text-muted">{showInstant(n.createdAt)}</p></li>)}</ul></Card>
      )}
      <NewRequest open={reqOpen} onClose={() => setReqOpen(false)} onDone={() => { setReqOpen(false); q.reload(); }} />
      {quoteFor && <QuoteDialog rfqId={quoteFor} onClose={() => setQuoteFor(null)} onDone={() => { setQuoteFor(null); q.reload(); }} />}
    </div>
  );
}

function NewRequest(props: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const f = useForm({ direction: 'offer', category: '', title: '', description: '', estValueRials: null as number | null, region: '', urgency: 'normal' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="درخواست تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('portal.request', {}, { ...v, estValueRials: v.estValueRials ?? undefined }, key); toast({ tone: 'ok', text: 'درخواست رسید؛ کارگزار با شما تماس می‌گیرد.' }); f.reset(); props.onDone(); })}>
        <Field label="چه می‌خواهید؟"><Select value={f.values.direction} onChange={(v) => f.set('direction', v)} options={[{ value: 'offer', label: 'کالا یا خدمت می‌دهم در برابر ملک' }, { value: 'need', label: 'کالا یا خدمت لازم دارم در برابر ملک' }, { value: 'purchase', label: 'خرید نقدی' }]} /></Field>
        <Field label="دسته" error={f.errors.category} hint="مثلاً آسانسور، تأسیسات، کاشی"><Input value={f.values.category} onChange={(v) => f.set('category', v)} /></Field>
        <Field label="عنوان" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} /></Field>
        <Field label="توضیح"><Textarea value={f.values.description} onChange={(v) => f.set('description', v)} /></Field>
        <Field label="ارزش تقریبی"><MoneyInput rials={f.values.estValueRials} onChange={(v) => f.set('estValueRials', v)} /></Field>
        <Field label="شهر"><Input value={f.values.region} onChange={(v) => f.set('region', v)} /></Field>
        <Field label="فوریت"><Select value={f.values.urgency} onChange={(v) => f.set('urgency', v)} options={Object.entries(URGENCY_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>فرستادن</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}

function QuoteDialog(props: { rfqId: number; onClose: () => void; onDone: () => void }) {
  const r = useLoad(() => get<{ title: string; items: { id: number; title: string; lineKind: string; quantity: number }[] }>('rfqs.show', { id: props.rfqId }), [props.rfqId]);
  const f = useForm({ goodsRials: null as number | null, servicesRials: null as number | null, deliveryDays: '', notes: '' });
  return (
    <Dialog open onClose={props.onClose} title={r.data ? `پیشنهاد برای «${r.data.title}»` : 'پیشنهاد قیمت'}>
      {r.data && <ul className="mb-3 text-sm text-muted">{r.data.items.map((i) => <li key={i.id}>{i.lineKind === 'goods' ? 'کالا' : 'خدمت'}: {i.title} × {i.quantity.toLocaleString('fa-IR')}</li>)}</ul>}
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('rfqs.quote', { id: props.rfqId }, { goodsRials: v.goodsRials ?? 0, servicesRials: v.servicesRials ?? 0, deliveryDays: Number(v.deliveryDays), notes: v.notes }, key); props.onDone(); })}>
        <Field label="مبلغ کالا" error={f.errors.goodsRials}><MoneyInput rials={f.values.goodsRials} onChange={(v) => f.set('goodsRials', v)} /></Field>
        <Field label="مبلغ خدمات (نصب، راه‌اندازی…)"><MoneyInput rials={f.values.servicesRials} onChange={(v) => f.set('servicesRials', v)} /></Field>
        <Field label="مدت تحویل (روز)" error={f.errors.deliveryDays}><Input value={f.values.deliveryDays} onChange={(v) => f.set('deliveryDays', v)} inputMode="numeric" dir="ltr" /></Field>
        <Field label="توضیح"><Input value={f.values.notes} onChange={(v) => f.set('notes', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت پیشنهاد</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}

interface PortalCaseData {
  id: number; number: string; title: string; status: string; disputed: boolean; stages: { key: string; name: string }[]; stageKey: string; dealStatus: string | null;
  legs: { id: number; kind: string; title: string; valueRials: number; dueDay: string | null; shareBp: number | null; fromName: string; toName: string; gives: number }[];
  contract: { version: number; status: string; sha256: string; body: string; signedAt: string | null; registrationCode: string | null } | null;
  obligations: Obligation[];
  disputes: { id: number; step: number; stepDueDay: string; status: string; outcome: string | null; summary: string }[];
  events: { text: string; at: string }[];
}

export function PortalCase(props: { id: number }) {
  const me = useMe();
  const q = useLoad(() => get<PortalCaseData>('portal.case', { id: props.id }), [props.id]);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const c = q.data;
  const idx = c.stages.findIndex((s) => s.key === c.stageKey);
  return (
    <div className="space-y-4">
      <PageHeader title={c.title} subtitle={c.number} actions={<Link to="/portal" className="text-sm text-brand">پرونده‌های من</Link>} />
      <ol className="flex gap-1 overflow-x-auto pb-1 text-xs">{c.stages.map((s, i) => <li key={s.key} className={`whitespace-nowrap rounded-full px-3 py-1 ${i < idx || c.status === 'closed' ? 'bg-ok-soft text-ok' : i === idx ? 'bg-brand text-on-brand' : 'bg-sunken text-muted'}`}>{s.name}</li>)}</ol>
      {c.legs.length > 0 && (
        <Card title="آنچه می‌دهید و می‌گیرید">
          <ul className="space-y-1 text-sm">{c.legs.map((l) => <li key={l.id} className="flex flex-wrap justify-between gap-2"><span>{l.gives ? 'می‌دهید' : 'می‌گیرید'}: {LEG_KIND_LABEL[l.kind]} — {l.title}{l.shareBp ? ` (${pct(l.shareBp)})` : ''}{l.dueDay ? ` — تا ${showDay(l.dueDay)}` : ''}</span><Money rials={l.valueRials} /></li>)}</ul>
        </Card>
      )}
      {c.obligations.length > 0 && (
        <Card title="تعهدها">
          <ul className="space-y-2">{c.obligations.map((o) => <ObligationCard key={o.id} o={o} myName={me.name} canSend={o.obligorPartyId === me.partyId && c.status === 'active'} canReview={false} canDispute={c.status === 'active' && !o.paused} onChange={q.reload} />)}</ul>
        </Card>
      )}
      {c.disputes.length > 0 && <Card title="اختلاف‌ها"><ul className="space-y-1 text-sm">{c.disputes.map((d) => <li key={d.id}>{d.summary} — {d.status === 'open' ? `گام ${d.step.toLocaleString('fa-IR')}، مهلت ${showDay(d.stepDueDay)}` : 'حل شد'}</li>)}</ul></Card>}
      {c.contract && (
        <Card title={`قرارداد (نسخه ${c.contract.version.toLocaleString('fa-IR')})`}>
          <p className="text-xs text-muted">امضا {showInstant(c.contract.signedAt)}{c.contract.registrationCode ? `، شماره ثبت ${c.contract.registrationCode}` : ''}، اثر انگشت <span className="num break-all">{c.contract.sha256.slice(0, 16)}…</span></p>
          <details className="mt-2"><summary className="cursor-pointer text-sm text-brand">متن قرارداد</summary><pre className="mt-2 max-h-[60dvh] overflow-auto whitespace-pre-wrap rounded-lg bg-sunken p-3 text-sm leading-7">{c.contract.body}</pre></details>
        </Card>
      )}
      <Card title="رویدادها"><ul className="space-y-1 text-sm">{c.events.map((e, i) => <li key={i}><span className="text-xs text-muted">{showInstant(e.at)}</span> — {e.text}</li>)}</ul></Card>
    </div>
  );
}
