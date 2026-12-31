/**
 * The «معامله» step of an agreement (decision 0041): the deal amount (what the supplier gives, and other goods or services added to the
 * contract), how the builder pays (part of a property by area and price per metre, cash, or something else), and the balance with
 * one-tap ways to cover the difference; then the pricing expert approves the amount and terms and the contract opens.
 *
 * Rules: directions are implied (the supplier gives goods and services, the builder pays), so nobody picks «giver» and «receiver»;
 * each row opens a sheet with its details; the balance says the difference in toman and who owes it; an agreement with other parties
 * (the company as intermediary, several suppliers) falls back to the full deal panel.
 * Never: hides an imbalance; decides here who may approve (the server refuses).
 */
import { useState } from 'react';
import { post } from '../../lib/api.ts';
import { Badge, Button, Card, DateField, Dialog, ErrorBox, Field, FormError, Input, MetaRow, Money, MoneyInput, Select, Skeleton, useForm, useToast } from '../../Components/ui.tsx';
import { Icon, type IconName } from '../../lib/icons.tsx';
import { can, useMe } from '../../main.tsx';
import { LEG_KIND_LABEL, UI_LABEL } from '../../../../shared/glossary.ts';
import { showDay, showInstant } from '../../../../shared/time.ts';
import { DealPanel, Guarantees, useDeal, type DealData, type Leg } from './DealPanel.tsx';
import type { CaseRef } from './ref.ts';

const fa = (n: number, digits = 2) => n.toLocaleString('fa-IR', { maximumFractionDigits: digits });
const toman = (rials: number) => `${fa(Math.round(rials / 10), 0)} تومان`;
const areaOf = (l: Leg) => (l.areaM2x100 ? l.areaM2x100 / 100 : null);

/** The deal section of an agreement: the simple steps when the agreement is one builder and one supplier, else the full panel. */
export function DealSection(props: { c: CaseRef; onChange: () => void }) {
  const q = useDeal(props.c.id);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={5} />;
  const d = q.data;
  const builder = d.parties.find((p) => p.side === 'builder');
  const supplier = d.parties.find((p) => p.side === 'supplier');
  const simple = !!d.deal && !!builder && !!supplier && d.parties.length === 2 && ['barter', 'purchase'].includes(d.deal.kind);
  if (!simple) return <DealPanel c={props.c} onChange={props.onChange} />;
  return <DealSimple d={d} c={props.c} builder={builder!} supplier={supplier!} onChange={() => { q.reload(); props.onChange(); }} />;
}

type Side = { partyId: number; name: string };
type PayKind = 'property' | 'cash' | 'other';
interface PayPrefill { kind: PayKind; amountRials?: number; assetId?: number; areaM2?: number; pricePerM2Rials?: number }

function DealSimple(props: { d: DealData; c: CaseRef; builder: Side; supplier: Side; onChange: () => void }) {
  const { d, builder, supplier } = props;
  const me = useMe();
  const toast = useToast();
  const draft = d.deal!.status === 'draft';
  const active = props.c.status === 'active';
  const editable = draft && active && can(me, 'deals.write');
  const [shown, setShown] = useState<Leg | null>(null);
  const [adding, setAdding] = useState<null | 'item' | PayPrefill>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const supplies = d.legs.filter((l) => l.fromPartyId === supplier.partyId && l.kind !== 'cash');
  const cashBack = d.legs.filter((l) => l.fromPartyId === supplier.partyId && l.kind === 'cash');
  const pays = d.legs.filter((l) => l.fromPartyId === builder.partyId);
  const sum = (ls: Leg[]) => ls.reduce((s, l) => s + l.valueRials, 0);
  const amount = sum(supplies);
  const paid = sum(pays) - sum(cashBack);
  const diff = amount - paid;
  const balanced = d.balance.balanced && d.legs.length > 0;
  const property = pays.find((l) => l.kind === 'asset_share' && areaOf(l));
  const perM2 = property ? property.valueRials / areaOf(property)! : 0;

  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn(); props.onChange(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const cover = () => run(async () => { await post('deals.balance', { id: d.deal!.id }, {}); toast({ tone: 'ok', text: 'فرق با نقد پوشش داده شد.' }); });
  const approve = () => run(async () => { await post('agreements.approveTerms', { id: props.c.id }, {}); toast({ tone: 'ok', text: 'مبلغ و مفاد تأیید شد؛ نوبت قرارداد و تضامین است.' }); });
  const decision = d.decisions.find((x) => x.decision === 'approve');

  return (
    <div className="space-y-4" data-deal-simple>
      <Card title="۱. مبلغ معامله" actions={<span className="text-lg font-bold"><Money rials={amount} /></span>}>
        <p className="-mt-1 mb-1 text-xs text-muted">آنچه {supplier.name} می‌دهد</p>
        {supplies.length === 0 ? <p className="text-sm text-muted">هنوز کالا یا خدمتی نیست.</p> : (
          <ul className="divide-y divide-line">{supplies.map((l) => <LegRow key={l.id} l={l} onOpen={() => setShown(l)} />)}</ul>
        )}
        {editable && <AddLink onClick={() => setAdding('item')}>افزودن کالا یا خدمت دیگر به قرارداد</AddLink>}
      </Card>

      <Card title={`۲. ${builder.name} چطور می‌پردازد؟`} actions={paid !== 0 ? <span className="text-lg font-bold"><Money rials={paid} /></span> : undefined}>
        {pays.length + cashBack.length === 0 ? <p className="text-sm text-muted">هنوز پرداختی نیست: با ملک، نقد یا چیز دیگر.</p> : (
          <ul className="divide-y divide-line">
            {pays.map((l) => <LegRow key={l.id} l={l} onOpen={() => setShown(l)} />)}
            {cashBack.map((l) => <LegRow key={l.id} l={l} back onOpen={() => setShown(l)} />)}
          </ul>
        )}
        {editable && <AddLink onClick={() => setAdding({ kind: 'property' })}>افزودن پرداخت</AddLink>}
      </Card>

      <Card title="۳. تراز" actions={balanced ? <Badge tone="ok"><Icon of="done" size="badge" />تراز است</Badge> : <Badge tone="warn"><Icon of="warning" size="badge" />تراز نیست</Badge>}>
        <Meter paid={paid} amount={amount} />
        {balanced ? <p className="mt-2 text-sm font-semibold text-ok">پرداخت سازنده با مبلغ معامله برابر است.</p>
          : amount === 0 ? <p className="mt-2 text-sm text-muted">اول کالا یا خدمت معامله را اضافه کنید.</p>
          : <p className="mt-2 text-sm font-semibold text-warn" data-diff>{diff > 0 ? `${builder.name} ${toman(diff)} کمتر می‌پردازد.` : `${builder.name} ${toman(-diff)} بیشتر می‌پردازد.`} این فرق چطور پرداخت شود؟</p>}
        {!balanced && editable && amount > 0 && (
          <div className="mt-3 grid gap-2">
            <Button variant="secondary" icon="payCash" busy={busy} onClick={cover}>{diff > 0 ? `نقد از سازنده، ${toman(diff)}` : `نقد به سازنده، ${toman(-diff)}`}</Button>
            {diff > 0 && property && perM2 > 0 && (
              <Button variant="secondary" icon="builder" onClick={() => setAdding({ kind: 'property', assetId: property.assetId ?? undefined, areaM2: Math.round((diff / perM2) * 100) / 100, pricePerM2Rials: Math.round(perM2) })}>
                متراژ بیشتر، {fa(Math.round((diff / perM2) * 100) / 100)} متر
              </Button>
            )}
            <Button variant="secondary" icon="otherItem" onClick={() => setAdding({ kind: diff > 0 ? 'other' : 'cash', amountRials: Math.abs(diff) })}>روش دیگر…</Button>
            {diff < 0 && <p className="text-xs text-muted">یا یکی از پرداخت‌های سازنده را باز کنید و حذف کنید تا کمتر شود.</p>}
          </div>
        )}
        {draft && balanced && active && can(me, 'valuation.write') && (
          <div className="mt-3 space-y-1">
            <Button icon="done" className="w-full" busy={busy} onClick={approve}>تأیید مبلغ و مفاد، رفتن به قرارداد</Button>
            <p className="text-xs text-muted">کارشناس قیمت‌گذاری یا کارشناس پرونده تأیید می‌کند؛ کمیتهٔ ریسک نیست.</p>
          </div>
        )}
        {draft && balanced && active && !can(me, 'valuation.write') && <p className="mt-3 text-sm text-muted">منتظر تأیید کارشناس قیمت‌گذاری.</p>}
        {!draft && decision && <p className="mt-3 text-sm text-muted">تأیید مبلغ و مفاد: {decision.decidedBy}، {showInstant(decision.at)}</p>}
        {err && <FormError message={err} />}
      </Card>

      {!draft && <Guarantees d={d} active={active} onDone={props.onChange} />}

      {shown && <LegSheet l={shown} d={d} editable={editable} onClose={() => setShown(null)} onChange={() => { setShown(null); props.onChange(); }} />}
      {adding === 'item' && <ItemSheet dealId={d.deal!.id} supplier={supplier} builder={builder} onClose={() => setAdding(null)} onDone={() => { setAdding(null); props.onChange(); }} />}
      {adding && adding !== 'item' && <PaySheet d={d} prefill={adding} supplier={supplier} builder={builder} onClose={() => setAdding(null)} onDone={() => { setAdding(null); props.onChange(); }} />}
    </div>
  );
}

function AddLink(props: { onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={props.onClick} className="press mt-1 flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand">
      <Icon of="add" />{props.children}
    </button>
  );
}

const LEG_ICON: Record<string, IconName> = { goods: 'kindGoods', service: 'kindService', cash: 'payCash', asset_share: 'builder', credit: 'otherItem' };

/** One leg in one row: what (up to two lines), a short line under it, the amount (under the name on a very small phone); the row opens its sheet. */
function LegRow(props: { l: Leg; back?: boolean; onOpen: () => void }) {
  const { l } = props;
  const sub = [
    props.back ? 'نقد به سازنده' : LEG_KIND_LABEL[l.kind],
    l.kind === 'asset_share' && areaOf(l) ? `${fa(areaOf(l)!)} متر × ${toman(l.valueRials / areaOf(l)!)}` : null,
    l.dueDay ? `سررسید ${showDay(l.dueDay)}` : null,
    l.condition,
  ].filter(Boolean).join(' · ');
  return (
    <li>
      <button type="button" data-leg={l.kind} onClick={props.onOpen} className="press flex min-h-14 w-full items-center gap-x-3 gap-y-1 py-2 text-start max-[379px]:flex-wrap">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-ctl bg-sunken text-muted"><Icon of={LEG_ICON[l.kind] ?? 'otherItem'} /></span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-semibold">{l.title}</span>
          <span className="line-clamp-2 text-xs text-muted">{sub}</span>
        </span>
        <span className={`text-sm font-bold max-[379px]:order-last max-[379px]:w-full max-[379px]:ps-12 ${props.back ? 'text-warn' : ''}`}>{props.back ? '−' : ''}<Money rials={l.valueRials} /></span>
        <Icon of="openDetail" className="text-muted" />
      </button>
    </li>
  );
}

function LegSheet(props: { l: Leg; d: DealData; editable: boolean; onClose: () => void; onChange: () => void }) {
  const { l } = props;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const notes = props.d.valuations.filter((v) => v.subjectType === 'leg' && v.subjectId === l.id);
  const remove = async () => {
    setBusy(true); setErr(null);
    try { await post('deals.removeLeg', { id: l.id }, {}); toast({ tone: 'ok', text: `«${l.title}» حذف شد.` }); props.onChange(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open sheet title={l.title} onClose={props.onClose}>
      <div className="space-y-3">
        <p className="text-2xl font-bold"><Money rials={l.valueRials} /></p>
        <MetaRow items={[
          { icon: LEG_ICON[l.kind] ?? 'otherItem', text: LEG_KIND_LABEL[l.kind] ?? l.kind },
          { icon: 'parties', label: 'از ← به', text: <>{l.fromName} ← {l.toName}</> },
          l.kind === 'asset_share' && !!areaOf(l) && { icon: 'unit', label: 'متراژ', text: `${fa(areaOf(l)!)} متر` },
          !!l.dueDay && { icon: 'due', label: 'سررسید', text: showDay(l.dueDay) },
        ]} />
        {l.condition && <p className="text-sm">شرط: {l.condition}</p>}
        {notes.map((v) => <p key={v.id} className="text-xs text-muted">کارشناسی: {v.note ?? ''} ({v.appraiser}، {showDay(v.day)})</p>)}
        {err && <FormError message={err} />}
        {props.editable && <Button variant="secondary" icon="remove" className="w-full hover:!text-bad" busy={busy} onClick={remove}>حذف از معامله</Button>}
        <Button variant="ghost" className="w-full" onClick={props.onClose}>{UI_LABEL.close}</Button>
      </div>
    </Dialog>
  );
}

/** Another good or service the supplier gives, added to the contract. */
function ItemSheet(props: { dealId: number; supplier: Side; builder: Side; onClose: () => void; onDone: () => void }) {
  const f = useForm({ kind: 'goods', title: '', valueRials: null as number | null, dueDay: '' });
  return (
    <Dialog open sheet title="کالا یا خدمت دیگر" onClose={props.onClose}>
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('deals.addLeg', { id: props.dealId }, { fromPartyId: props.supplier.partyId, toPartyId: props.builder.partyId, kind: v.kind, title: v.title, valueRials: v.valueRials ?? undefined, dueDay: v.dueDay || undefined }, key);
        props.onDone();
      })}>
        <p className="text-sm text-muted">{props.supplier.name} به {props.builder.name} می‌دهد.</p>
        <Choice value={f.values.kind} onChange={(x) => f.set('kind', x)} options={[['goods', 'کالا', 'kindGoods'], ['service', 'خدمت', 'kindService']]} />
        <Field label="چه چیزی" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} placeholder="مثلاً پمپ آتش‌نشانی" /></Field>
        <Field label="ارزش" error={f.errors.valueRials}><MoneyInput rials={f.values.valueRials} onChange={(v) => f.set('valueRials', v)} /></Field>
        <Field label="تحویل تا (اختیاری)" error={f.errors.dueDay}><DateField optional yearsAhead={5} value={f.values.dueDay} onChange={(v) => f.set('dueDay', v)} /></Field>
        <FormError message={f.errors.form} />
        <Button type="submit" icon="add" className="w-full" busy={f.busy}>افزودن به معامله</Button>
      </form>
    </Dialog>
  );
}

/** One way the builder pays: part of a property (area × price per metre, with the appraisal), cash, or something else. */
function PaySheet(props: { d: DealData; prefill: PayPrefill; supplier: Side; builder: Side; onClose: () => void; onDone: () => void }) {
  const p = props.prefill;
  const assets = props.d.assets.filter((a) => a.ownerPartyId === props.builder.partyId);
  const f = useForm({
    kind: p.kind, assetId: p.assetId ? String(p.assetId) : assets.length === 1 ? String(assets[0]!.id) : '', areaM2: p.areaM2 ? String(p.areaM2) : '',
    pricePerM2: (p.pricePerM2Rials ?? null) as number | null, appraiser: '', appraisedOn: '', amount: (p.amountRials ?? null) as number | null, title: '', dueDay: '', condition: '',
  });
  const v = f.values;
  const area = Number(v.areaM2.replace(/[٫,]/g, '.'));
  const value = area > 0 && v.pricePerM2 ? Math.round(area * v.pricePerM2) : null;
  const asset = assets.find((a) => String(a.id) === v.assetId);
  const submit = f.submit(async (x, key) => {
    const deal = { id: props.d.deal!.id };
    if (x.kind === 'property') {
      await post('deals.addProperty', deal, { assetId: Number(x.assetId) || undefined, areaM2: area || undefined, pricePerM2Rials: x.pricePerM2 ?? undefined, appraiser: x.appraiser || undefined, appraisedOn: x.appraisedOn || undefined }, key);
    } else {
      await post('deals.addLeg', deal, {
        fromPartyId: props.builder.partyId, toPartyId: props.supplier.partyId, kind: x.kind === 'cash' ? 'cash' : 'credit',
        title: x.kind === 'cash' ? 'نقد' : x.title, valueRials: x.amount ?? undefined, dueDay: x.dueDay || undefined, condition: x.condition || undefined,
      }, key);
    }
    props.onDone();
  });
  return (
    <Dialog open sheet title="افزودن پرداخت سازنده" onClose={props.onClose}>
      <form className="space-y-3" onSubmit={submit}>
        <Choice value={v.kind} onChange={(x) => f.set('kind', x as PayKind)} options={[['property', 'ملک', 'builder'], ['cash', 'نقد', 'payCash'], ['other', 'چیز دیگر', 'otherItem']]} />
        {v.kind === 'property' && <>
          <Field label="کدام ملک" error={f.errors.assetId} hint={assets.length ? undefined : 'سازنده ملکی ثبت نکرده؛ از صفحهٔ پروژه یا سازنده واحد را اضافه کنید.'}>
            <Select value={v.assetId} onChange={(x) => f.set('assetId', x)} placeholder={assets.length ? UI_LABEL.choose : 'ملکی نیست'}
              options={assets.map((a) => ({ value: String(a.id), label: `${a.title}${a.areaM2x100 ? ` · ${fa(a.areaM2x100 / 100)} متر` : ''}` }))} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="متراژ" error={f.errors.areaM2} hint={asset?.areaM2x100 ? `از ${fa(asset.areaM2x100 / 100)} متر` : undefined}><Input value={v.areaM2} onChange={(x) => f.set('areaM2', x)} inputMode="decimal" dir="ltr" placeholder="۸۵" /></Field>
            <Field label="قیمت هر متر" error={f.errors.pricePerM2Rials}><MoneyInput rials={v.pricePerM2} onChange={(x) => f.set('pricePerM2', x)} /></Field>
          </div>
          <p className="rounded-ctl bg-sunken p-3 text-sm">ارزش این پرداخت: <b>{value ? <Money rials={value} /> : '—'}</b> <span className="text-xs text-muted">(متراژ × قیمت هر متر)</span></p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="کارشناس (اختیاری)"><Input value={v.appraiser} onChange={(x) => f.set('appraiser', x)} /></Field>
            <Field label="تاریخ کارشناسی" error={f.errors.appraisedOn}><DateField optional yearsBack={1} value={v.appraisedOn} onChange={(x) => f.set('appraisedOn', x)} /></Field>
          </div>
        </>}
        {v.kind !== 'property' && <>
          {v.kind === 'other' && <Field label="چه چیزی" error={f.errors.title}><Input value={v.title} onChange={(x) => f.set('title', x)} placeholder="مثلاً چک سه‌ماهه یا خودرو" /></Field>}
          <Field label="مبلغ" error={f.errors.valueRials}><MoneyInput rials={v.amount} onChange={(x) => f.set('amount', x)} /></Field>
          <Field label="سررسید (اختیاری)" error={f.errors.dueDay}><DateField optional yearsAhead={5} value={v.dueDay} onChange={(x) => f.set('dueDay', x)} /></Field>
          <Field label="شرط یا اقساط (اختیاری)"><Input value={v.condition} onChange={(x) => f.set('condition', x)} placeholder="مثلاً در ۳ قسط" /></Field>
        </>}
        <FormError message={f.errors.form} />
        <Button type="submit" icon="add" className="w-full" busy={f.busy}>افزودن به پرداخت‌ها</Button>
      </form>
    </Dialog>
  );
}

/** A row of big choice buttons with an icon (one tap, 64 px). */
function Choice(props: { value: string; onChange: (v: string) => void; options: [string, string, IconName][] }) {
  return (
    <div role="radiogroup" className="grid gap-2" style={{ gridTemplateColumns: `repeat(${props.options.length}, minmax(0, 1fr))` }}>
      {props.options.map(([k, label, icon]) => {
        const on = props.value === k;
        return (
          <button key={k} type="button" role="radio" aria-checked={on} data-value={k} onClick={() => props.onChange(k)}
            className={`press flex min-h-16 flex-col items-center justify-center gap-1 rounded-ctl border text-sm font-semibold ${on ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface text-ink'}`}>
            <Icon of={icon} />{label}
          </button>
        );
      })}
    </div>
  );
}

/** How much of the deal amount the builder's payments cover. */
function Meter(props: { paid: number; amount: number }) {
  const pct = props.amount > 0 ? Math.max(0, Math.min(100, (props.paid / props.amount) * 100)) : 0;
  const tone = props.amount > 0 && props.paid === props.amount ? 'bg-ok' : 'bg-warn';
  return (
    <div>
      <div className="h-2.5 overflow-hidden rounded-full bg-sunken" role="img" aria-label={`پرداخت سازنده ${fa(pct, 0)}٪ از مبلغ معامله`}>
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted"><span>پرداخت سازنده: <Money rials={props.paid} /></span><span>مبلغ معامله: <Money rials={props.amount} /></span></div>
    </div>
  );
}

