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
import { Link, useQuery } from '../lib/router.tsx';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, Field, FormError, Input, MetaRow, Money, MoneyInput, PageHeader, Select, Skeleton, StatusPill, Textarea, useForm, useLoad, useToast, type StatusKey } from '../Components/ui.tsx';
import { CategoryPicker } from '../Components/CategoryPicker.tsx';
import { Icon } from '../lib/icons.tsx';
import { ObligationCard, type Obligation } from '../Components/Obligation.tsx';
import { HealthBar, type Health } from '../Components/Health.tsx';
import { FlowStrip, type Flow } from '../Components/FlowStrip.tsx';
import { useMe } from '../main.tsx';
import { DIRECTION_LABEL, LEG_KIND_LABEL, LINE_KIND_LABEL, LIQUIDITY_STATUS_LABEL, NAV_LABEL, PRICE_REVIEW_LABEL, REQUEST_STATUS_LABEL, SHARE_STATUS_LABEL, SIDE_LABEL, UI_LABEL, URGENCY_LABEL, ASSET_KIND_LABEL } from '../../../shared/glossary.ts';
import { showDay, showInstant } from '../../../shared/time.ts';
import { usePageData } from '../lib/page.ts';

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
  referrals: { id: number; name: string; requests: { number: string; status: string; phase: string }[] }[];
  comparisons: { id: number; title: string; status: string; mode: string; caseNumber: string; needTitle: string | null;
    quotes: { label: string; totalRials: number; deliveryDays: number; techNote: string | null; acceptsBarter: boolean; priceReview: string | null; tier: string | null; won: boolean }[] }[];
  needs: { id: number; caseId: number; caseNumber: string; title: string; flow: Flow }[];
}
const pct = (bp: number) => `${(bp / 100).toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪`;
const HEALTH_STATUS: Record<'green' | 'yellow' | 'red', StatusKey> = { green: 'onTrack', yellow: 'nearDue', red: 'late' };

export function PortalHome() {
  const q = usePageData<Home>();
  const [reqOpen, setReqOpen] = useState(useQuery('new') === '1');
  const [quoteFor, setQuoteFor] = useState<number | null>(null);
  const toast = useToast();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const h = q.data;
  const askCash = async (shareId: number) => {
    try { await post('liquidity.request', {}, { shareId }); toast({ tone: 'ok', text: 'درخواست نقد ثبت شد.' }); q.reload(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title={h.party.name}
        actions={<><Button onClick={() => setReqOpen(true)}>درخواست تازه</Button><a className="inline-flex min-h-11 items-center gap-1 px-2 text-sm text-brand" href={href('portal.export')} download aria-label="دریافت همه داده‌های من"><Icon of="download" size="badge" />داده‌های من</a></>} />
      {h.score && <MetaRow className="-mt-2" items={[{ icon: 'tier', text: <>رتبه {h.score.tier}</> }, { icon: 'due', label: 'اعتبار تا', text: showDay(h.score.validUntil) }]} />}
      {h.todo.length > 0 && (
        <Card title="کارهای من">
          <ul className="space-y-2">
            {h.todo.map((t) => (
              <li key={t.id}><Link to={`/portal/cases/${t.caseId}`} className="block rounded-ctl border border-line p-2 hover:bg-sunken">
                <div className="flex flex-wrap justify-between gap-2"><span>{t.title}</span><StatusPill status={t.paused ? 'disputes' : t.state === 'rejected' ? 'rejected' : HEALTH_STATUS[t.health]} /></div>
                <MetaRow items={[{ icon: 'cases', text: <bdi className="num">{t.caseNumber}</bdi> }, { icon: 'due', label: 'مهلت', text: showDay(t.dueDay) }, !!t.evidenceHint && { icon: 'camera', label: 'مدرک', text: t.evidenceHint }]} />
              </Link></li>
            ))}
          </ul>
        </Card>
      )}
      {h.rfqs.length > 0 && (
        <Card title="دعوت به قیمت">
          <ul className="space-y-2 text-sm">{h.rfqs.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2"><span>{r.title}{r.needByDay ? <span className="text-muted"> · تا {showDay(r.needByDay)}</span> : null}</span><Button variant={r.quoted ? 'secondary' : 'primary'} onClick={() => setQuoteFor(r.id)}>{r.quoted ? 'تغییر قیمت' : 'دادن قیمت'}</Button></li>)}</ul>
        </Card>
      )}
      <Card title={NAV_LABEL.portal}>
        {h.cases.length === 0 ? <Empty icon="cases" title="پرونده‌ای ندارید" /> : (
          <ul className="space-y-2">
            {h.cases.map((c) => (
              <li key={c.id}><Link to={`/portal/cases/${c.id}`} className="block rounded-ctl border border-line p-3 hover:bg-sunken">
                <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{c.title}</span><span className="flex gap-1">{c.disputed && <StatusPill status="disputes" />}<Badge>{SIDE_LABEL[c.side] ?? c.side}</Badge></span></div>
                <p className="text-sm text-muted"><bdi className="num">{c.number}</bdi> · {c.status === 'active' ? `${(c.stageIndex + 1).toLocaleString('fa-IR')}/${c.stageCount.toLocaleString('fa-IR')} ${c.stageName}` : c.status === 'closed' ? 'پایان' : 'متوقف'}</p>
                <div className="mt-2 h-1.5 rounded-full bg-sunken"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${c.status === 'closed' ? 100 : ((c.stageIndex + 1) / c.stageCount) * 100}%` }} /></div>
              </Link></li>
            ))}
          </ul>
        )}
      </Card>
      {h.shares.length > 0 && (
        <Card title="سهم‌های من">
          <ul className="space-y-2 text-sm">
            {h.shares.map((s) => (
              <li key={s.id} className="rounded-ctl border border-line p-2">
                <div className="flex flex-wrap justify-between gap-2"><span>{pct(s.shareBp)} {s.assetTitle} ({ASSET_KIND_LABEL[s.assetKind]})</span><Badge tone={s.status === 'final' ? 'ok' : s.status === 'blocked' ? 'bad' : 'neutral'}>{SHARE_STATUS_LABEL[s.status === 'final' || s.status === 'blocked' ? s.status : 'provisional']}</Badge></div>
                <div className="mt-1 h-1.5 rounded-full bg-sunken" aria-hidden="true"><div className="h-1.5 rounded-full bg-ok" style={{ width: `${(s.releasedBp / Math.max(1, s.shareBp)) * 100}%` }} /></div>
                <p className="mt-0.5 text-xs text-muted">آزادشده: {pct(s.releasedBp)}</p>
                {s.liquidityStatus ? <Badge tone="warn">{NAV_LABEL.liquidity}: {LIQUIDITY_STATUS_LABEL[s.liquidityStatus]}</Badge> : s.status !== 'blocked' && <Button className="mt-1" variant="ghost" onClick={() => askCash(s.id)}>نقد لازم دارم</Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {h.liquidity.some((l) => l.status === 'offered') && (
        <Card title="پیشنهاد نقد">
          <ul className="text-sm">{h.liquidity.filter((l) => l.status === 'offered').map((l) => <li key={l.id}><strong><Money rials={l.offerRials} /></strong> <span className="text-muted">برای ارزش</span> <Money rials={l.expectedRials} /></li>)}</ul>
          <p className="mt-1 text-xs text-muted">قبول: تماس با کارشناس پرونده</p>
        </Card>
      )}
      {h.requests.length > 0 && (
        <Card title="درخواست‌های من"><ul className="space-y-1 text-sm">{h.requests.map((r) => <li key={r.id} className="flex flex-wrap justify-between gap-2"><span>{r.title} · {DIRECTION_LABEL[r.direction]}</span><Badge tone={r.status === 'new' ? 'warn' : 'ok'}>{REQUEST_STATUS_LABEL[r.status] ?? r.status}</Badge></li>)}</ul></Card>
      )}
      {(h.needs ?? []).length > 0 && (
        <Card title="نیازهای شما کجاست">
          <ul className="space-y-3">{h.needs.map((n) => (
            <li key={n.id} className="text-sm">
              <p><span className="font-medium">{n.title}</span> <span className="text-xs text-muted">· پرونده <bdi className="num">{n.caseNumber}</bdi></span></p>
              <FlowStrip flow={n.flow} />
            </li>))}</ul>
        </Card>
      )}
      {h.comparisons.length > 0 && (
        <Card title="پیشنهادها برای نیازهای شما">
          <p className="mb-2 text-sm text-muted">نام تأمین‌کننده‌ها پس از امضای قرارداد کارگزاری دیده می‌شود.</p>
          <ul className="space-y-3">{h.comparisons.map((r) => (
            <li key={r.id}>
              <p className="font-medium">{r.needTitle ?? r.title} <span className="text-sm text-muted">· <bdi className="num">{r.caseNumber}</bdi></span></p>
              {r.quotes.length === 0 ? <p className="text-sm text-muted">هنوز پیشنهادی نرسیده</p> : (
                <ul className="mt-1 space-y-1 text-sm">{r.quotes.map((x) => (
                  <li key={x.label} className={`rounded-ctl border p-2 ${x.won ? 'border-ok' : 'border-line'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-1"><span className="font-medium">{x.label}</span>
                      <span className="flex flex-wrap gap-1">{x.tier && <Badge><Icon of="tier" size="badge" />رتبه {x.tier}</Badge>}{x.priceReview && <Badge tone={x.priceReview === 'fair' ? 'ok' : 'warn'}>{PRICE_REVIEW_LABEL[x.priceReview]}</Badge>}{x.won && <Badge tone="ok">انتخاب شد</Badge>}</span></div>
                    <p><Money rials={x.totalRials} /> · {x.deliveryDays.toLocaleString('fa-IR')} روز{r.mode !== 'cash' && (x.acceptsBarter ? ' · ملک می‌گیرد' : ' · فقط نقدی')}</p>
                    {x.techNote && <p className="text-muted">{x.techNote}</p>}
                  </li>))}</ul>
              )}
            </li>))}</ul>
        </Card>
      )}
      {h.referrals.length > 0 && (
        <Card title="معرفی‌های شما">
          <ul className="space-y-2 text-sm">{h.referrals.map((r) => (
            <li key={r.id}><p className="font-medium">{r.name}</p>
              {r.requests.length === 0 ? <p className="text-muted">هنوز درخواستی ثبت نشده</p> : r.requests.map((c) => <p key={c.number} className="text-muted"><bdi className="num">{c.number}</bdi> · {c.status === 'active' ? c.phase : 'بسته شد'}</p>)}
            </li>))}</ul>
        </Card>
      )}
      {h.notifications.length > 0 && (
        <Card title="پیام‌ها"><ul className="space-y-2 text-sm">{h.notifications.map((n) => <li key={n.id}><p className="font-medium">{n.title}</p><p className="text-muted">{n.body}</p><MetaRow items={[{ icon: 'when', text: showInstant(n.createdAt) }]} /></li>)}</ul></Card>
      )}
      <NewRequest open={reqOpen} onClose={() => setReqOpen(false)} onDone={() => { setReqOpen(false); q.reload(); }} />
      {quoteFor && <QuoteDialog rfqId={quoteFor} onClose={() => setQuoteFor(null)} onDone={() => { setQuoteFor(null); q.reload(); }} />}
    </div>
  );
}

function NewRequest(props: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const f = useForm({ direction: 'offer', categoryId: '', title: '', description: '', estValueRials: null as number | null, region: '', urgency: 'normal' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="درخواست تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('portal.request', {}, { ...v, categoryId: Number(v.categoryId) || undefined, estValueRials: v.estValueRials ?? undefined }, key); toast({ tone: 'ok', text: 'درخواست رسید.' }); f.reset(); props.onDone(); })}>
        <Field label="نوع"><Select value={f.values.direction} onChange={(v) => f.set('direction', v)} options={[{ value: 'offer', label: 'می‌دهم، در برابر ملک' }, { value: 'need', label: 'لازم دارم، در برابر ملک' }, { value: 'purchase', label: 'خرید نقدی' }]} /></Field>
        <Field label="دسته" error={f.errors.category}><CategoryPicker value={f.values.categoryId} onChange={(id) => f.set('categoryId', id)} /></Field>
        <Field label="عنوان" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} /></Field>
        <Field label="توضیح"><Textarea value={f.values.description} onChange={(v) => f.set('description', v)} /></Field>
        <Field label="ارزش تقریبی"><MoneyInput rials={f.values.estValueRials} onChange={(v) => f.set('estValueRials', v)} /></Field>
        <Field label="شهر"><Input value={f.values.region} onChange={(v) => f.set('region', v)} /></Field>
        <Field label="فوریت"><Select value={f.values.urgency} onChange={(v) => f.set('urgency', v)} options={Object.entries(URGENCY_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>فرستادن</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

function QuoteDialog(props: { rfqId: number; onClose: () => void; onDone: () => void }) {
  const r = useLoad(() => get<{ title: string; mode: string; items: { id: number; title: string; lineKind: string; quantity: number }[] }>('rfqs.show', { id: props.rfqId }), [props.rfqId]);
  const f = useForm({ goodsRials: null as number | null, servicesRials: null as number | null, deliveryDays: '', notes: '', techNote: '', acceptsBarter: false });
  return (
    <Dialog open onClose={props.onClose} title={r.data ? r.data.title : 'قیمت'}>
      {r.data && <ul className="mb-3 text-sm text-muted">{r.data.items.map((i) => <li key={i.id}>{LINE_KIND_LABEL[i.lineKind]}: {i.title} × {i.quantity.toLocaleString('fa-IR')}</li>)}</ul>}
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('rfqs.quote', { id: props.rfqId }, { goodsRials: v.goodsRials ?? 0, servicesRials: v.servicesRials ?? 0, deliveryDays: Number(v.deliveryDays), notes: v.notes, techNote: v.techNote, acceptsBarter: v.acceptsBarter }, key); props.onDone(); })}>
        {r.data?.mode === 'barter' && <p className="rounded-ctl bg-sunken p-2 text-sm">این استعلام تهاتری است: بهای کار را با ملک سازنده می‌گیرید.</p>}
        <Field label="مبلغ کالا" error={f.errors.goodsRials}><MoneyInput rials={f.values.goodsRials} onChange={(v) => f.set('goodsRials', v)} /></Field>
        <Field label="مبلغ خدمات"><MoneyInput rials={f.values.servicesRials} onChange={(v) => f.set('servicesRials', v)} /></Field>
        <Field label="مدت تحویل (روز)" error={f.errors.deliveryDays}><Input value={f.values.deliveryDays} onChange={(v) => f.set('deliveryDays', v)} inputMode="numeric" dir="ltr" /></Field>
        <Field label="پیشنهاد فنی" hint="برند، مشخصات، ضمانت"><Input id="q-tech" value={f.values.techNote} onChange={(v) => f.set('techNote', v)} /></Field>
        {r.data?.mode === 'both' && <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={f.values.acceptsBarter} onChange={(e) => f.set('acceptsBarter', e.target.checked)} />ملک هم می‌گیرم (تهاتر)</label>}
        <Field label="توضیح"><Input value={f.values.notes} onChange={(v) => f.set('notes', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>فرستادن قیمت</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

interface PortalCaseData {
  id: number; number: string; title: string; status: string; disputed: boolean; stages: { key: string; name: string }[]; stageKey: string; dealStatus: string | null;
  legs: { id: number; kind: string; title: string; valueRials: number; dueDay: string | null; shareBp: number | null; fromName: string; toName: string; gives: number }[];
  contract: { version: number; status: string; sha256: string; body: string; signedAt: string | null; registrationCode: string | null } | null;
  draft: { version: number; body: string; sha256: string; createdAt: string } | null;
  amendment: { id: number; version: number; body: string; sha256: string; reason: string | null; decision: string | null } | null;
  obligations: Obligation[];
  health: Health;
  disputes: { id: number; step: number; stepDueDay: string; status: string; outcome: string | null; summary: string }[];
  events: { text: string; at: string }[];
}

export function PortalCase(props: { id: number }) {
  const me = useMe();
  const q = usePageData<PortalCaseData>();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const c = q.data;
  const idx = c.stages.findIndex((s) => s.key === c.stageKey);
  return (
    <div className="space-y-4">
      <PageHeader title={c.title} actions={<Link to="/portal" className="flex min-h-11 items-center gap-1 text-sm text-brand"><Icon of="cases" size="badge" />{NAV_LABEL.portal}</Link>} />
      <MetaRow className="-mt-2" items={[{ icon: 'regNo', label: 'شماره', text: <bdi className="num">{c.number}</bdi> }, c.disputed && { icon: 'disputes', text: 'در اختلاف' }]} />
      <ol className="flex gap-1 overflow-x-auto pb-1 text-xs">{c.stages.map((s, i) => <li key={s.key} className={`whitespace-nowrap rounded-full px-3 py-1 ${i < idx || c.status === 'closed' ? 'bg-ok-soft text-ok' : i === idx ? 'bg-brand text-on-brand' : 'bg-sunken text-muted'}`}>{s.name}</li>)}</ol>
      <PortalProformas caseId={c.id} />
      {c.amendment && <AmendmentCard a={c.amendment} onChange={q.reload} />}
      {c.legs.length > 0 && (
        <Card title="می‌دهید و می‌گیرید">
          <ul className="space-y-1 text-sm">{c.legs.map((l) => <li key={l.id} className="flex flex-wrap justify-between gap-2"><span><Badge tone={l.gives ? 'warn' : 'ok'}>{l.gives ? 'می‌دهید' : 'می‌گیرید'}</Badge> {l.title}<MetaRow items={[{ icon: 'category', text: LEG_KIND_LABEL[l.kind] }, !!l.shareBp && { icon: 'share', label: 'سهم', text: pct(l.shareBp!) }, !!l.dueDay && { icon: 'due', label: 'تا', text: showDay(l.dueDay) }]} /></span><Money rials={l.valueRials} /></li>)}</ul>
        </Card>
      )}
      {c.obligations.length > 0 && (
        <Card title="تعهدها" actions={<Link to={`/portal/cases/${c.id}/report`} className="flex min-h-11 items-center text-sm text-brand">گزارش ماهانه</Link>}>
          <HealthBar h={c.health} />
          <ul className="space-y-2">{c.obligations.map((o) => <ObligationCard key={o.id} o={o} myName={me.name} canSend={o.obligorPartyId === me.partyId && c.status === 'active'} canReview={false} canDispute={c.status === 'active' && !o.paused} onChange={q.reload}
            canReceive={o.beneficiaryPartyId === me.partyId && c.status === 'active'} canReport={o.obligorPartyId === me.partyId && c.status === 'active'} />)}</ul>
        </Card>
      )}
      {c.disputes.length > 0 && <Card title="اختلاف‌ها"><ul className="space-y-1 text-sm">{c.disputes.map((d) => <li key={d.id}>{d.summary} · {d.status === 'open' ? `گام ${d.step.toLocaleString('fa-IR')} · مهلت ${showDay(d.stepDueDay)}` : 'حل شد'}</li>)}</ul></Card>}
      {c.draft && (
        <Card title={`پیش‌نویس قرارداد (نسخه ${c.draft.version.toLocaleString('fa-IR')})`}>
          <p className="text-sm text-muted">هنوز امضا نشده؛ اگر بندی را قبول ندارید به کارشناس پرونده بگویید.</p>
          <details className="mt-2"><summary className="flex min-h-11 cursor-pointer items-center text-sm text-brand">خواندن متن</summary><pre className="mt-2 max-h-[60dvh] overflow-auto whitespace-pre-wrap rounded-ctl bg-sunken p-3 text-sm leading-7">{c.draft.body}</pre></details>
        </Card>
      )}
      {c.contract && (
        <Card title={`قرارداد (نسخه ${c.contract.version.toLocaleString('fa-IR')})`}>
          <MetaRow items={[{ icon: 'signed', label: 'امضا', text: showInstant(c.contract.signedAt) }, !!c.contract.registrationCode && { icon: 'regNo', label: 'شماره ثبت', text: <bdi className="num">{c.contract.registrationCode}</bdi> }]} />
          <details className="mt-2"><summary className="cursor-pointer text-sm text-brand">متن قرارداد</summary><pre className="mt-2 max-h-[60dvh] overflow-auto whitespace-pre-wrap rounded-ctl bg-sunken p-3 text-sm leading-7">{c.contract.body}</pre></details>
        </Card>
      )}
      <Card title="سابقه"><ul className="space-y-1 text-sm">{c.events.map((e, i) => <li key={i}><span className="text-xs text-muted">{showInstant(e.at)}</span> · {e.text}</li>)}</ul></Card>
    </div>
  );
}

/** An amendment waiting for this party: read the new text, then «می‌پذیرم» or «نمی‌پذیرم» with a reason. */
function AmendmentCard(props: { a: NonNullable<PortalCaseData['amendment']>; onChange: () => void }) {
  const toast = useToast();
  const [reject, setReject] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const a = props.a;
  const decide = async (accept: boolean) => {
    setBusy(true);
    try { await post('portal.amendDecide', { id: a.id }, { accept, reason: accept ? undefined : reason }); toast({ tone: 'ok', text: accept ? 'پذیرفتید؛ کارشناس پرونده خبردار شد.' : 'نپذیرفتید؛ کارشناس پرونده خبردار شد.' }); props.onChange(); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <Card title={`الحاقیه (نسخه ${a.version.toLocaleString('fa-IR')})`} actions={a.decision ? <Badge tone={a.decision === 'accept' ? 'ok' : 'bad'}>{a.decision === 'accept' ? 'پذیرفتید' : 'نپذیرفتید'}</Badge> : <Badge tone="warn">منتظر شما</Badge>}>
      {a.reason && <p className="text-sm">دلیل: {a.reason}</p>}
      <details className="mt-2"><summary className="min-h-11 cursor-pointer py-2 text-sm text-brand">متن تازه</summary><pre className="mt-2 max-h-[60dvh] overflow-auto whitespace-pre-wrap rounded-ctl bg-sunken p-3 text-sm leading-7">{a.body}</pre></details>
      {!a.decision && (reject ? (
        <div className="mt-2 space-y-2">
          <Field label="چرا نمی‌پذیرید؟"><Textarea value={reason} onChange={setReason} rows={2} /></Field>
          <div className="flex gap-2"><Button variant="danger" busy={busy} disabled={!reason.trim()} onClick={() => void decide(false)}>نمی‌پذیرم</Button><Button variant="secondary" onClick={() => setReject(false)}>{UI_LABEL.close}</Button></div>
        </div>
      ) : <div className="mt-2 flex gap-2"><Button busy={busy} onClick={() => void decide(true)}>الحاقیه را می‌پذیرم</Button><Button variant="secondary" disabled={busy} onClick={() => setReject(true)}>نمی‌پذیرم</Button></div>)}
    </Card>
  );
}

interface ProformaRow { id: number; status: string; giveRials: number; takeRials: number; validUntil: string | null }

/** Quotes sent to this party: the frozen text, and «می‌پذیرم» / «نمی‌پذیرم» while it is open (owner decision: accept or reject only). */
function PortalProformas(props: { caseId: number }) {
  const list = useLoad(() => get<ProformaRow[]>('proformas.ofCase', { id: props.caseId }), [props.caseId]);
  if (!list.data?.length) return null;
  return <Card title="پیش‌فاکتورها"><ul className="space-y-3">{list.data.map((r) => <PortalProforma key={r.id} id={r.id} onChange={list.reload} />)}</ul></Card>;
}

function PortalProforma(props: { id: number; onChange: () => void }) {
  const toast = useToast();
  const q = useLoad(() => get<{ id: number; status: string; body: string | null; validUntil: string | null; giveRials: number; takeRials: number }>('proformas.show', { id: props.id }), [props.id]);
  const [reject, setReject] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  if (!q.data) return <Skeleton lines={2} />;
  const p = q.data;
  const decide = async (accept: boolean) => {
    setBusy(true);
    try { await post('portal.proformaDecide', { id: p.id }, { accept, reason: accept ? undefined : reason }); toast({ tone: 'ok', text: accept ? 'پذیرفتید؛ کارشناس پرونده قرارداد را آماده می‌کند.' : 'رد شد؛ کارشناس پرونده خبردار شد.' }); q.reload(); props.onChange(); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const label: Record<string, string> = { sent: 'منتظر پاسخ شما', accepted: 'پذیرفتید', rejected: 'رد کردید', converted: 'پذیرفتید' };
  return (
    <li className="rounded-ctl border border-line p-3">
      <div className="flex items-center justify-between gap-2"><b><Money rials={p.giveRials} /></b><Badge tone={p.status === 'sent' ? 'brand' : p.status === 'rejected' ? 'bad' : 'ok'}>{label[p.status] ?? p.status}</Badge></div>
      {p.validUntil && p.status === 'sent' && <p className="text-xs text-muted">اعتبار تا {showDay(p.validUntil)}</p>}
      {p.body && <pre className="mt-2 max-h-[50dvh] overflow-auto whitespace-pre-wrap rounded-ctl bg-sunken p-3 font-sans text-sm leading-7">{p.body}</pre>}
      {p.status === 'sent' && (reject ? (
        <div className="mt-2 space-y-2">
          <Field label="چرا؟ (اختیاری)"><Textarea value={reason} onChange={setReason} rows={2} /></Field>
          <div className="flex gap-2"><Button variant="danger" busy={busy} onClick={() => void decide(false)}>رد پیش‌فاکتور</Button><Button variant="secondary" onClick={() => setReject(false)}>{UI_LABEL.back}</Button></div>
        </div>
      ) : (
        <div className="mt-2 flex gap-2"><Button busy={busy} onClick={() => void decide(true)}>می‌پذیرم</Button><Button variant="secondary" disabled={busy} onClick={() => setReject(true)}>نمی‌پذیرم</Button></div>
      ))}
    </li>
  );
}
