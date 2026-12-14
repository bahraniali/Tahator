/**
 * One need: its one next step on top, the suppliers asked, the offers as one short row per supplier (tap → a sheet with every detail and action),
 * and the agreement once it is made (decisions 0037, 0040).
 *
 * Rules: the next step comes from the server; an offer's new version needs a one-line reason; a liked offer becomes an agreement with one tap;
 * dropping a need is undone from the toast.
 * Never: shows one supplier's offer to another; edits an offer in place (a new version is a new row); decides here who may review prices.
 */
import { useState } from 'react';
import { href, post } from '../lib/api.ts';
import { Link, navigate } from '../lib/router.tsx';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, FormError, MetaRow, Money, PageHeader, Skeleton, useForm, useToast } from '../Components/ui.tsx';
import { InlineReason } from '../Components/InlineReason.tsx';
import { Icon } from '../lib/icons.tsx';
import { OfferDialog } from '../Components/OfferDialog.tsx';
import { AttachedFiles } from '../Components/Attach.tsx';
import { Files } from '../Components/Files.tsx';
import { SupplierChooser, type SupplierFit } from '../Components/SupplierSuggest.tsx';
import { can, useMe } from '../main.tsx';
import { NAV_LABEL, NEED_MODE_LABEL, NEED_STATUS_LABEL, OFFER_SOURCE_LABEL, PRICE_REVIEW_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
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
  const [shown, setShown] = useState<number | null>(null);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const { need: n, offers, asked } = q.data;
  const open = n.status === 'open' && !n.agreementId;
  const bySupplier = new Map<number, Offer[]>();
  for (const o of offers) bySupplier.set(o.supplierPartyId, [...(bySupplier.get(o.supplierPartyId) ?? []), o]);
  const rows = [...bySupplier.values()].sort(byCheapest);
  const shownList = shown == null ? null : bySupplier.get(shown) ?? null;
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
          <ul className="-mx-1 divide-y divide-line">
            {rows.map((list) => <OfferRow key={list[0]!.supplierPartyId} list={list} onOpen={() => setShown(list[0]!.supplierPartyId)} />)}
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
      {/* the item's photos and plans stay folded, so they do not push the next step down; files already there show above the fold (0047) */}
      <AttachedFiles ownerType="need" ownerId={n.id} label="عکس و نقشهٔ قلم" />
      {write && (
        <details className="rounded-card border border-line bg-surface px-4">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">افزودن عکس یا نقشه</summary>
          <div className="pb-3"><Files ownerType="need" ownerId={n.id} canUpload /></div>
        </details>
      )}
      {open && write && <NeedEnd id={n.id} title={n.title} onChange={q.reload} />}
      {n.status === 'dropped' && <p className="text-sm text-muted">{NEED_STATUS_LABEL.dropped}{n.statusReason ? `: ${n.statusReason}` : ''}</p>}
      <AskDialog open={asking} needId={n.id} suggested={q.data.suggested} exclude={[n.builderPartyId, ...asked.map((a) => a.supplierPartyId)]} onClose={() => setAsking(false)} onDone={() => { setAsking(false); q.reload(); }} />
      {shownList && <OfferSheet list={shownList} open={open} write={write} hasAgreement={!!n.agreementId} needId={n.id} onClose={() => setShown(null)}
        onRevise={() => { setShown(null); setOfferFor({ supplierPartyId: shownList[0]!.supplierPartyId, revise: true }); }} onChange={q.reload} />}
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

const current = (list: Offer[]) => list.find((o) => o.state === 'current') ?? null;
/** Cheapest current offer first; a supplier whose offer was taken back goes last. */
function byCheapest(a: Offer[], b: Offer[]) {
  const x = current(a), y = current(b);
  if (!x || !y) return x ? -1 : y ? 1 : 0;
  return total(x) - total(y);
}

/** Where an offer stands, in one word and one colour: new (not sent yet), waiting for the builder, liked, declined, taken back. */
function offerStatus(o: Offer | null): { text: string; tone: 'brand' | 'warn' | 'ok' | 'bad' | 'neutral'; icon?: 'waiting' | 'liked' | 'declined' } {
  if (!o) return { text: 'پس گرفته شد', tone: 'neutral' };
  if (o.builderResponse === 'liked') return { text: 'پسندید', tone: 'ok', icon: 'liked' };
  if (o.builderResponse === 'declined') return { text: 'نپسندید', tone: 'bad', icon: 'declined' };
  if (o.sentAt) return { text: 'منتظر سازنده', tone: 'warn', icon: 'waiting' };
  return { text: 'تازه', tone: 'brand' };
}

/** One supplier in one row: name, total and delivery, status; the whole row opens the sheet (design ج, decision 0040). */
function OfferRow(props: { list: Offer[]; onOpen: () => void }) {
  const cur = current(props.list);
  const st = offerStatus(cur);
  return (
    <li>
      <button type="button" data-offer-row onClick={props.onOpen}
        className="press flex min-h-16 w-full items-center gap-3 rounded-ctl px-1 py-2 text-start hover:bg-sunken">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{props.list[0]!.supplierName}</span>
          {cur && <span className="block text-sm text-muted"><Money rials={total(cur)} /> · تحویل {cur.deliveryDays.toLocaleString('fa-IR')} روز</span>}
        </span>
        <Badge tone={st.tone}>{st.icon && <Icon of={st.icon} size="badge" />}{st.text}</Badge>
        <Icon of="openDetail" className="text-muted" />
      </button>
    </li>
  );
}

/** Everything about one supplier's offer, with one main action for where it stands and the rarer ones below it. */
function OfferSheet(props: { list: Offer[]; open: boolean; write: boolean; hasAgreement: boolean; needId: number; onClose: () => void; onRevise: () => void; onChange: () => void }) {
  const cur = current(props.list);
  const old = props.list.filter((o) => o !== cur);
  const first = props.list[0]!;
  const me = useMe();
  const toast = useToast();
  const [ask, setAsk] = useState<null | 'withdraw' | 'declined'>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn(); setAsk(null); props.onChange(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const review = (verdict: string) => run(async () => { await post('offers.reviewPrice', { id: cur!.id }, { verdict }); toast({ tone: 'ok', text: PRICE_REVIEW_LABEL[verdict]! }); });
  const acts = props.open && props.write && !!cur;
  const st = offerStatus(cur);
  return (
    <Dialog open sheet title={first.supplierName} onClose={props.onClose}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link to={`/parties/${first.supplierPartyId}`} className="flex min-h-11 items-center text-sm text-brand">پروندهٔ تأمین‌کننده</Link>
          <span className="flex items-center gap-2">
            {cur && <span className="text-xs text-muted">نسخهٔ {cur.version.toLocaleString('fa-IR')}</span>}
            <Badge tone={st.tone}>{st.icon && <Icon of={st.icon} size="badge" />}{st.text}</Badge>
          </span>
        </div>
        {cur ? (<>
          <p className="text-2xl font-bold"><Money rials={total(cur)} /></p>
          <MetaRow items={[
            { icon: 'kindGoods', label: 'کالا', text: <Money rials={cur.goodsRials} /> },
            cur.servicesRials > 0 && { icon: 'kindService', label: 'خدمت', text: <Money rials={cur.servicesRials} /> },
            cur.propertyBp > 0 && { icon: 'builder', label: 'سهم ملکی', text: pct(cur.propertyBp) },
            { icon: 'due', label: 'تحویل', text: `${cur.deliveryDays.toLocaleString('fa-IR')} روز` },
            { icon: 'share', text: OFFER_SOURCE_LABEL[cur.source] ?? cur.source },
            !!cur.receivedOn && { icon: 'when', label: 'رسید', text: showDay(cur.receivedOn) },
          ]} />
          {cur.scopeNote && <p className="text-sm">{cur.scopeNote}</p>}
          {cur.changeNote && <p className="text-xs text-muted">تغییر این نسخه: {cur.changeNote}</p>}
          {cur.builderNote && <p className="text-sm">سازنده: {cur.builderNote}</p>}
          {cur.documentId && <a className="flex min-h-11 items-center text-sm text-brand underline" href={href('documents.download', { id: cur.documentId })} target="_blank" rel="noopener">فایل پیشنهاد</a>}
          <AttachedFiles ownerType="offer" ownerId={cur.id} />
          <AttachedFiles ownerType="offer_reply" ownerId={cur.id} label="پیوست سازنده" />
          {cur.priceReview ? <Badge tone={cur.priceReview === 'fair' ? 'ok' : 'warn'}>{PRICE_REVIEW_LABEL[cur.priceReview]}{cur.priceReviewedBy ? ` (${cur.priceReviewedBy})` : ''}</Badge>
            : props.open && can(me, 'prices.write') && (
            <div data-offer-review>
              <p className="mb-1.5 text-xs font-medium text-muted">نظر مالی دربارهٔ قیمت</p>
              <div role="group" aria-label="نظر مالی دربارهٔ قیمت" className="grid grid-cols-3 overflow-hidden rounded-ctl border border-line">
                {([['fair', 'مناسب', 'priceFair'], ['high', 'گران', 'priceHigh'], ['low', 'ارزان', 'priceLow']] as const).map(([v, label, icon]) => (
                  <button key={v} type="button" disabled={busy} onClick={() => review(v)} title={PRICE_REVIEW_LABEL[v]}
                    className="press flex min-h-11 items-center justify-center gap-1.5 border-line bg-surface text-sm font-semibold text-ink [&:not(:first-child)]:border-s disabled:opacity-60">
                    <Icon of={icon} />{label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {acts && !cur.sentAt && (
            <Button icon="send" className="w-full" busy={busy} onClick={() => run(async () => { await post('needs.send', { id: props.needId }, { offerIds: [cur.id] }); toast({ tone: 'ok', text: 'برای سازنده فرستاده شد.' }); })}>فرستادن برای سازنده</Button>
          )}
          {acts && cur.sentAt && !cur.builderResponse && (
            <div className="space-y-1.5" data-offer-response>
              <p className="text-xs font-medium text-muted">پاسخ سازنده (اگر تلفنی یا حضوری گفت، همین‌جا ثبت کنید)</p>
              <div className="grid grid-cols-2 gap-2">
                <Button icon="liked" busy={busy} onClick={() => run(async () => { await post('offers.respond', { id: cur.id }, { response: 'liked' }); })}>پسندید</Button>
                <Button icon="declined" variant="secondary" onClick={() => setAsk('declined')}>نپسندید</Button>
              </div>
            </div>
          )}
          {acts && cur.builderResponse === 'liked' && !props.hasAgreement && (
            <Button icon="agreement" className="w-full" busy={busy} onClick={() => run(async () => { const r = await post<{ id: number }>('agreements.create', {}, { offerIds: [cur.id] }); navigate(`/agreements/${r.id}`); })}>
              ساختن توافق با {first.supplierName}
            </Button>
          )}
          {acts && (
            <div className="grid grid-cols-2 gap-2" data-offer-more>
              <Button variant="secondary" icon="newVersion" onClick={props.onRevise}>نسخهٔ تازه</Button>
              <Button variant="secondary" icon="withdraw" className="hover:!text-bad" onClick={() => setAsk('withdraw')}>پس گرفتن</Button>
            </div>
          )}
          {ask && <InlineReason label={ask === 'withdraw' ? 'چرا پس گرفته شد؟' : 'سازنده چه گفت؟'} busy={busy} onCancel={() => setAsk(null)}
            onSubmit={(reason) => run(async () => { if (ask === 'withdraw') await post('offers.withdraw', { id: cur.id }, { reason }); else await post('offers.respond', { id: cur.id }, { response: 'declined', note: reason }); })} />}
        </>) : <p className="text-sm text-muted">این تأمین‌کننده پیشنهادش را پس گرفت.</p>}
        {old.length > 0 && (
          <details className="text-sm">
            <summary className="flex min-h-11 cursor-pointer items-center text-muted">نسخه‌های قبلی ({old.length.toLocaleString('fa-IR')})</summary>
            <ul className="space-y-1">{old.map((o) => (
              <li key={o.id} className="flex flex-wrap justify-between gap-2"><span>نسخهٔ {o.version.toLocaleString('fa-IR')}: <Money rials={total(o)} />{o.state === 'withdrawn' ? ' (پس گرفته شد)' : ''}</span>
                {o.changeNote && <span className="text-xs text-muted">{o.changeNote}</span>}</li>))}</ul>
          </details>
        )}
        {err && <FormError message={err} />}
        <Button variant="ghost" className="w-full" onClick={props.onClose}>{UI_LABEL.close}</Button>
      </div>
    </Dialog>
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
