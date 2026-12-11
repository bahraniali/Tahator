/**
 * One need: its one next step on top, the suppliers asked, the offers by supplier with every version, and the agreement once it is made (decision 0037).
 *
 * Rules: the next step comes from the server; an offer's new version needs a one-line reason; a liked offer becomes an agreement with one tap;
 * dropping a need is undone from the toast.
 * Never: shows one supplier's offer to another; edits an offer in place (a new version is a new row); decides here who may review prices.
 */
import { useState } from 'react';
import { href, post } from '../lib/api.ts';
import { Link, navigate } from '../lib/router.tsx';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, FormError, MetaRow, Money, PageHeader, Skeleton, StatusPill, useForm, useToast } from '../Components/ui.tsx';
import { InlineReason } from '../Components/InlineReason.tsx';
import { Icon } from '../lib/icons.tsx';
import { OfferDialog } from '../Components/OfferDialog.tsx';
import { SupplierChooser, type SupplierFit } from '../Components/SupplierSuggest.tsx';
import { can, useMe } from '../main.tsx';
import { NAV_LABEL, NEED_MODE_LABEL, NEED_STATUS_LABEL, OFFER_RESPONSE_LABEL, OFFER_SOURCE_LABEL, PRICE_REVIEW_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { showDay, showInstant } from '../../../shared/time.ts';
import { usePageData } from '../lib/page.ts';

interface Offer {
  id: number; supplierPartyId: number; supplierName: string; version: number; state: string; goodsRials: number; servicesRials: number; propertyBp: number; deliveryDays: number;
  scopeNote: string | null; source: string; receivedOn: string | null; documentId: number | null; changeNote: string | null; priceReview: string | null; priceReviewNote: string | null;
  priceReviewedBy: string | null; sentAt: string | null; builderResponse: string | null; builderNote: string | null; builderResponseVia: string | null; createdAt: string;
}
interface NeedData {
  need: {
    id: number; title: string; status: string; statusReason: string | null; mode: string | null; quantity: string | null; estValueRials: number | null; note: string | null; categoryName: string | null;
    builderPartyId: number; builderName: string; projectId: number | null; projectName: string | null; ownerName: string | null; agreementId: number | null; agreementNumber: string | null;
    step: string; stepLabel: string; unsent: number; liked: number;
  };
  offers: Offer[]; asked: { supplierPartyId: number; supplierName: string; sentAt: string }[]; suggested: SupplierFit[]; builderMandateSigned: boolean;
}

const total = (o: Offer) => o.goodsRials + o.servicesRials;
const pct = (bp: number) => `${(bp / 100).toLocaleString('fa-IR')}٪`;

export function NeedShow() {
  const q = usePageData<NeedData>();
  const me = useMe();
  const write = can(me, 'offers.write');
  const [asking, setAsking] = useState(false);
  const [offerFor, setOfferFor] = useState<{ supplierPartyId?: number; revise: boolean } | null>(null);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const { need: n, offers, asked } = q.data;
  const open = n.status === 'open' && !n.agreementId;
  const bySupplier = new Map<number, Offer[]>();
  for (const o of offers) bySupplier.set(o.supplierPartyId, [...(bySupplier.get(o.supplierPartyId) ?? []), o]);
  return (
    <div className="space-y-3">
      <PageHeader title={n.title} actions={<Link to="/needs" className="flex min-h-11 items-center text-sm text-brand">{NAV_LABEL.needs}</Link>} />
      <MetaRow className="-mt-2" items={[
        { icon: 'builder', label: 'سازنده', text: <Link to={`/parties/${n.builderPartyId}`} className="text-brand">{n.builderName}</Link> },
        !!n.projectName && { icon: 'projects', label: 'پروژه', text: <Link to={`/projects/${n.projectId}`} className="text-brand">{n.projectName}</Link> },
        !!n.categoryName && { icon: 'category', label: 'دسته', text: n.categoryName },
        !!n.mode && { icon: 'value', label: 'پرداخت', text: NEED_MODE_LABEL[n.mode] ?? n.mode },
        !!n.quantity && { icon: 'regNo', label: 'مقدار', text: n.quantity },
        n.estValueRials != null && { icon: 'value', label: 'ارزش تقریبی', text: <Money rials={n.estValueRials} /> },
        !!n.ownerName && { icon: 'person', label: 'مسئول', text: n.ownerName },
      ]} />
      {n.note && <p className="text-sm">{n.note}</p>}
      <NextStep d={q.data} write={write} onAsk={() => setAsking(true)} onOffer={() => setOfferFor({ revise: false })} onChange={q.reload} />
      {!q.data.builderMandateSigned && n.status === 'open' && (
        <p className="rounded-ctl bg-warn-soft p-3 text-sm text-warn">قرارداد کارگزاری سازنده هنوز امضا نشده؛ سازنده پیشنهادها را بی‌نام می‌بیند. <Link to={`/parties/${n.builderPartyId}`} className="underline">پروندهٔ سازنده</Link></p>
      )}
      <Card title={`پیشنهادها (${bySupplier.size.toLocaleString('fa-IR')})`} actions={open && write ? <Button variant="secondary" icon="add" className="whitespace-nowrap" onClick={() => setOfferFor({ revise: false })}>ثبت پیشنهاد</Button> : undefined}>
        {bySupplier.size === 0 ? <Empty icon="prices" title="هنوز پیشنهادی نیست" text={asked.length ? 'منتظر قیمت تأمین‌کننده‌ها هستیم؛ پیشنهاد تلفنی را هم می‌شود همین‌جا ثبت کرد.' : 'اول از چند تأمین‌کننده قیمت بخواهید.'} /> : (
          <ul className="space-y-3">
            {[...bySupplier.values()].map((list) => <SupplierOffers key={list[0]!.supplierPartyId} list={list} open={open} write={write}
              onRevise={() => setOfferFor({ supplierPartyId: list[0]!.supplierPartyId, revise: true })} onChange={q.reload} />)}
          </ul>
        )}
      </Card>
      <Card title={`از چه کسانی قیمت خواستیم (${asked.length.toLocaleString('fa-IR')})`} actions={open && write ? <Button variant="secondary" icon="ask" className="whitespace-nowrap" onClick={() => setAsking(true)}>قیمت بخواهید</Button> : undefined}>
        {asked.length === 0 ? <p className="text-sm text-muted">هنوز از کسی قیمت نخواسته‌اید.</p> : (
          <ul className="divide-y divide-line text-sm">{asked.map((a) => (
            <li key={a.supplierPartyId} className="flex min-h-11 items-center justify-between gap-2">
              <Link to={`/parties/${a.supplierPartyId}`} className="text-brand">{a.supplierName}</Link>
              <span className="text-xs text-muted">{showInstant(a.sentAt)}</span>
            </li>))}</ul>
        )}
      </Card>
      {open && write && <NeedEnd id={n.id} title={n.title} onChange={q.reload} />}
      {n.status === 'dropped' && <p className="text-sm text-muted">{NEED_STATUS_LABEL.dropped}{n.statusReason ? `: ${n.statusReason}` : ''}</p>}
      <AskDialog open={asking} needId={n.id} suggested={q.data.suggested} exclude={[n.builderPartyId, ...asked.map((a) => a.supplierPartyId)]} onClose={() => setAsking(false)} onDone={() => { setAsking(false); q.reload(); }} />
      {offerFor && <OfferDialog needId={n.id} supplierPartyId={offerFor.supplierPartyId} revise={offerFor.revise} exclude={[n.builderPartyId, ...bySupplier.keys()]}
        suggested={[...asked.filter((a) => !bySupplier.has(a.supplierPartyId)).map((a): SupplierFit => ({ id: a.supplierPartyId, name: a.supplierName, fit: 'item', place: 'unknown', score: null, tier: null, reasons: [{ kind: 'item', text: 'از او قیمت خواسته‌ایم' }] })),
          ...q.data.suggested].slice(0, 3)}
        onClose={() => setOfferFor(null)} onDone={() => { setOfferFor(null); q.reload(); }} />}
    </div>
  );
}

/** The one thing to do now, with its button; a waiting step says who it waits for. */
function NextStep(props: { d: NeedData; write: boolean; onAsk: () => void; onOffer: () => void; onChange: () => void }) {
  const { need: n, offers } = props.d;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const unsent = offers.filter((o) => o.state === 'current' && !o.sentAt);
  const liked = offers.filter((o) => o.state === 'current' && o.builderResponse === 'liked');
  let action = null;
  if (n.agreementId) action = <Link to={`/agreements/${n.agreementId}`} className="font-medium text-brand">دیدن توافق <bdi className="num">{n.agreementNumber}</bdi></Link>;
  else if (!props.write || n.status !== 'open') action = null;
  else if (n.step === 'ask') action = <Button icon="ask" onClick={props.onAsk}>قیمت بخواهید</Button>;
  else if (n.step === 'waiting_offers') action = <Button variant="secondary" icon="add" onClick={props.onOffer}>ثبت پیشنهاد رسیده</Button>;
  else if (n.step === 'send') action = <Button icon="send" busy={busy} onClick={() => run(async () => { await post('needs.send', { id: n.id }, { offerIds: unsent.map((o) => o.id) }); props.onChange(); })}>فرستادن {unsent.length.toLocaleString('fa-IR')} پیشنهاد برای سازنده</Button>;
  else if (n.step === 'agree') action = (
    <div className="flex flex-wrap gap-2">{liked.map((o) => (
      <Button key={o.id} icon="agreement" busy={busy} onClick={() => run(async () => { const r = await post<{ id: number }>('agreements.create', {}, { offerIds: [o.id] }); navigate(`/agreements/${r.id}`); })}>
        ساختن توافق با {o.supplierName}
      </Button>))}</div>
  );
  else if (n.step === 'declined') action = <Button variant="secondary" icon="ask" onClick={props.onAsk}>از تأمین‌کنندهٔ دیگر قیمت بخواهید</Button>;
  return (
    <Card>
      <p className="mb-2 flex flex-wrap items-center gap-2"><span className="text-sm text-muted">کار بعدی:</span><span className="font-semibold">{n.stepLabel}</span></p>
      {action}
      {err && <FormError message={err} />}
    </Card>
  );
}

/** One supplier's offers: the current version in full, older versions in one line each with what changed. */
function SupplierOffers(props: { list: Offer[]; open: boolean; write: boolean; onRevise: () => void; onChange: () => void }) {
  const cur = props.list.find((o) => o.state === 'current');
  const old = props.list.filter((o) => o !== cur);
  return (
    <li className="rounded-card border border-line p-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <Link to={`/parties/${props.list[0]!.supplierPartyId}`} className="font-medium text-brand">{props.list[0]!.supplierName}</Link>
        {cur && <span className="text-xs text-muted">نسخهٔ {cur.version.toLocaleString('fa-IR')}</span>}
      </div>
      {cur ? <CurrentOffer o={cur} open={props.open} write={props.write} onRevise={props.onRevise} onChange={props.onChange} /> : <p className="text-sm text-muted">پیشنهاد پس گرفته شد.</p>}
      {old.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center text-muted">نسخه‌های قبلی ({old.length.toLocaleString('fa-IR')})</summary>
          <ul className="space-y-1">{old.map((o) => (
            <li key={o.id} className="flex flex-wrap justify-between gap-2"><span>نسخهٔ {o.version.toLocaleString('fa-IR')}: <Money rials={total(o)} />{o.state === 'withdrawn' ? ' (پس گرفته شد)' : ''}</span>
              {o.changeNote && <span className="text-xs text-muted">{o.changeNote}</span>}</li>))}</ul>
        </details>
      )}
    </li>
  );
}

function CurrentOffer(props: { o: Offer; open: boolean; write: boolean; onRevise: () => void; onChange: () => void }) {
  const { o } = props;
  const me = useMe();
  const toast = useToast();
  const [ask, setAsk] = useState<null | 'withdraw' | 'declined'>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn(); setAsk(null); props.onChange(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const review = (verdict: string) => run(async () => { await post('offers.reviewPrice', { id: o.id }, { verdict }); toast({ tone: 'ok', text: PRICE_REVIEW_LABEL[verdict]! }); });
  return (
    <div className="space-y-2">
      <MetaRow items={[
        { icon: 'kindGoods', label: 'کالا', text: <Money rials={o.goodsRials} /> },
        o.servicesRials > 0 && { icon: 'kindService', label: 'خدمت', text: <Money rials={o.servicesRials} /> },
        o.propertyBp > 0 && { icon: 'builder', label: 'سهم ملکی', text: pct(o.propertyBp) },
        { icon: 'due', label: 'تحویل', text: `${o.deliveryDays.toLocaleString('fa-IR')} روز` },
        { icon: 'share', text: OFFER_SOURCE_LABEL[o.source] ?? o.source },
        !!o.receivedOn && { icon: 'when', label: 'رسید', text: showDay(o.receivedOn) },
      ]} />
      {o.scopeNote && <p className="text-sm">{o.scopeNote}</p>}
      {o.changeNote && <p className="text-xs text-muted">تغییر این نسخه: {o.changeNote}</p>}
      <div className="flex flex-wrap gap-1">
        {o.priceReview && <Badge tone={o.priceReview === 'fair' ? 'ok' : 'warn'}>{PRICE_REVIEW_LABEL[o.priceReview]}{o.priceReviewedBy ? ` (${o.priceReviewedBy})` : ''}</Badge>}
        {o.sentAt && !o.builderResponse && <StatusPill status="waiting" label="منتظر پاسخ سازنده" />}
        {o.builderResponse && <Badge tone={o.builderResponse === 'liked' ? 'ok' : 'bad'}>{OFFER_RESPONSE_LABEL[o.builderResponse]}{o.builderNote ? `: ${o.builderNote}` : ''}</Badge>}
        {o.documentId && <a className="flex min-h-11 items-center text-sm text-brand underline" href={href('documents.download', { id: o.documentId })} target="_blank" rel="noopener">فایل پیشنهاد</a>}
      </div>
      {props.open && can(me, 'prices.write') && !o.priceReview && (
        <div className="rounded-ctl bg-sunken p-2" data-offer-review>
          <p className="mb-1.5 text-xs font-medium text-muted">نظر مالی دربارهٔ قیمت</p>
          <div role="group" aria-label="نظر مالی دربارهٔ قیمت" className="grid grid-cols-3 gap-1.5">
            {([['fair', 'مناسب', 'priceFair'], ['high', 'گران', 'priceHigh'], ['low', 'ارزان', 'priceLow']] as const).map(([v, label, icon]) => (
              <button key={v} type="button" disabled={busy} onClick={() => review(v)} title={PRICE_REVIEW_LABEL[v]}
                className="press flex min-h-11 items-center justify-center gap-1.5 rounded-ctl border border-line bg-surface text-sm font-semibold text-ink disabled:opacity-60">
                <Icon of={icon} />{label}
              </button>
            ))}
          </div>
        </div>
      )}
      {props.open && props.write && o.sentAt && !o.builderResponse && (
        <div className="space-y-1.5" data-offer-response>
          <p className="text-xs font-medium text-muted">پاسخ سازنده (اگر تلفنی یا حضوری گفت، همین‌جا ثبت کنید)</p>
          <div className="grid grid-cols-2 gap-2">
            <Button icon="liked" busy={busy} onClick={() => run(async () => { await post('offers.respond', { id: o.id }, { response: 'liked' }); })}>پسندید</Button>
            <Button icon="declined" variant="secondary" onClick={() => setAsk('declined')}>نپسندید</Button>
          </div>
        </div>
      )}
      {props.open && props.write && (
        <div className="flex flex-wrap items-center gap-1 border-t border-line pt-2" data-offer-more>
          <Button variant="quiet" icon="newVersion" onClick={props.onRevise}>نسخهٔ تازه</Button>
          <Button variant="quiet" icon="withdraw" className="hover:!text-bad" onClick={() => setAsk('withdraw')}>پس گرفتن</Button>
        </div>
      )}
      {ask && <InlineReason label={ask === 'withdraw' ? 'چرا پس گرفته شد؟' : 'سازنده چه گفت؟'} busy={busy} onCancel={() => setAsk(null)}
        onSubmit={(reason) => run(async () => { if (ask === 'withdraw') await post('offers.withdraw', { id: o.id }, { reason }); else await post('offers.respond', { id: o.id }, { response: 'declined', note: reason }); })} />}
      {err && <FormError message={err} />}
    </div>
  );
}

/** Ask suppliers for a price: the three that fit the need best (scope, area, score), any other by search or «+ طرف تازه». */
function AskDialog(props: { open: boolean; needId: number; suggested: SupplierFit[]; exclude: number[]; onClose: () => void; onDone: () => void }) {
  const f = useForm({ picked: [] as number[] });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="از چه کسانی قیمت بخواهیم؟">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('needs.ask', { id: props.needId }, { supplierPartyIds: v.picked }, key); f.reset(); props.onDone();
      })}>
        <SupplierChooser active={props.open} suggested={props.suggested} exclude={props.exclude} value={f.values.picked} onChange={(x) => f.set('picked', x)} />
        {f.errors.suppliers && <p className="text-sm text-bad" role="alert">{f.errors.suppliers}</p>}
        <p className="text-xs text-muted">تأمین‌کننده‌ای که حساب درگاه دارد، درخواست را در درگاه خودش می‌بیند و قیمت می‌دهد.</p>
        <FormError message={f.errors.form} />
        <div className="flex gap-2">
          <Button type="submit" icon="ask" busy={f.busy} disabled={!f.values.picked.length}>
            {f.values.picked.length ? `فرستادن برای ${f.values.picked.length.toLocaleString('fa-IR')} تأمین‌کننده` : 'یکی را انتخاب کنید'}
          </Button>
          <Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Delete the need for good (only the history line on the builder's page stays), or set it aside with undo. */
function NeedEnd(props: { id: number; title: string; onChange: () => void }) {
  const [ask, setAsk] = useState<null | 'drop' | 'delete'>(null);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const del = async (reason: string) => {
    setBusy(true); setErr(null);
    try {
      await post('needs.delete', { id: props.id }, { reason });
      toast({ tone: 'ok', text: `«${props.title}» حذف شد؛ در تاریخچهٔ سازنده ثبت ماند.` });
      navigate('/needs');
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (ask === 'drop') return <DropNeed id={props.id} title={props.title} onChange={props.onChange} open onCancel={() => setAsk(null)} />;
  if (ask === 'delete') return (
    <div className="space-y-2">
      <InlineReason label="چرا این نیاز کامل حذف می‌شود؟ (پیشنهادها و درخواست‌های قیمتش هم پاک می‌شوند)" busy={busy} onCancel={() => setAsk(null)} onSubmit={del} />
      <FormError message={err ?? undefined} />
    </div>
  );
  return (
    <div className="flex flex-wrap gap-1">
      <Button variant="quiet" icon="onHold" onClick={() => setAsk('drop')}>کنار گذاشتن</Button>
      <Button variant="quiet" icon="remove" className="hover:!text-bad" onClick={() => setAsk('delete')}>حذف کامل</Button>
    </div>
  );
}

function DropNeed(props: { id: number; title: string; onChange: () => void; open?: boolean; onCancel?: () => void }) {
  const toast = useToast();
  const [ask, setAsk] = useState(!!props.open);
  const [busy, setBusy] = useState(false);
  const drop = async (reason: string) => {
    setBusy(true);
    try {
      await post('needs.drop', { id: props.id }, { dropped: true, reason });
      toast({ tone: 'ok', text: `«${props.title}» کنار رفت.`, undo: async () => { await post('needs.drop', { id: props.id }, { dropped: false }); props.onChange(); } });
      props.onChange();
    } finally { setBusy(false); setAsk(false); }
  };
  return ask ? <InlineReason label="چرا کنار می‌رود؟" busy={busy} onCancel={() => { setAsk(false); props.onCancel?.(); }} onSubmit={drop} />
    : <Button variant="ghost" onClick={() => setAsk(true)}>کنار گذاشتن این نیاز</Button>;
}
