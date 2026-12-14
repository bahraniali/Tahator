/**
 * Settings → «فهرست قیمت»: finance sets the cash and barter price of each catalog item from a day, with the broker's discount cap.
 *
 * Rules: a new price is a new row (the old one stays in the short history); items without a price say «قیمت ندارد»;
 *        the form is open only with prices.write, which the server checks again.
 * Never: edits a price in place; shows a supplier's own price as finance's.
 */
import { useState } from 'react';
import { usePageData } from '../lib/page.ts';
import { post } from '../lib/api.ts';
import { Badge, Button, Card, DateField, Empty, ErrorBox, Field, FormError, Input, Money, MoneyInput, PageHeader, Select, Skeleton, useForm } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { NAV_LABEL, OFFERING_KIND_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { showDay } from '../../../shared/time.ts';
import { matchesSearch } from '../../../shared/persian.ts';
import { RIAL, toMinor, useCurrencies } from '../Components/Currency.tsx';
import { AttachPicker, AttachedFiles, uploadAll } from '../Components/Attach.tsx';

interface Price { priceId?: number; cashPriceRials: number | null; barterPriceRials: number | null; maxDiscountBp: number; validFrom: string; validUntil: string | null; currency?: string | null; cashPriceMinor?: number | null; barterPriceMinor?: number | null }
interface Item { id: number; title: string; kind: string; unit: string | null; category: string; supplierName: string; price: Price | null; history: Price[] }

const pct = (bp: number) => `${(bp / 100).toLocaleString('fa-IR', { maximumFractionDigits: 2 })}٪`;

export function Prices() {
  const q = usePageData<Item[]>();
  const [q2, setQ] = useState('');
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  const items = (q.data ?? []).filter((i) => !q2 || matchesSearch(`${i.title} ${i.category} ${i.supplierName}`, q2));
  const missing = (q.data ?? []).filter((i) => !i.price).length;
  return (
    <div className="space-y-3">
      <PageHeader title={NAV_LABEL.prices} subtitle={missing ? `${missing.toLocaleString('fa-IR')} قلم هنوز قیمت ندارد.` : undefined} />
      <Input type="search" value={q2} onChange={setQ} placeholder="جستجو" />
      {!q.data ? <Skeleton lines={6} /> : items.length === 0 ? <Empty icon="prices" title="قلمی در کاتالوگ نیست" /> : (
        <div className="grid gap-3 md:grid-cols-2">{items.map((i) => <PriceCard key={i.id} i={i} onChange={q.reload} />)}</div>
      )}
    </div>
  );
}

function PriceCard(props: { i: Item; onChange: () => void }) {
  const me = useMe();
  const [edit, setEdit] = useState(false);
  const i = props.i;
  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-bold">{i.title}</h2>
          <p className="text-xs text-muted">{i.category} · {OFFERING_KIND_LABEL[i.kind] ?? i.kind} · {i.supplierName}{i.unit ? ` · هر ${i.unit}` : ''}</p>
        </div>
        {i.price ? <Badge tone="ok">از {showDay(i.price.validFrom)}</Badge> : <Badge tone="warn">قیمت ندارد</Badge>}
      </div>
      {i.price && (
        <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
          {i.price.currency && <div className="col-span-3 text-xs text-muted">به {i.price.currency} — تبدیل با نرخ امروز</div>}
          <div><dt className="text-muted">نقدی</dt><dd>{i.price.cashPriceRials != null ? <Money rials={i.price.cashPriceRials} /> : '—'}</dd></div>
          <div><dt className="text-muted">تهاتری</dt><dd>{i.price.barterPriceRials != null ? <Money rials={i.price.barterPriceRials} /> : '—'}</dd></div>
          <div><dt className="text-muted">سقف تخفیف</dt><dd>{pct(i.price.maxDiscountBp)}</dd></div>
        </dl>
      )}
      {i.price?.priceId && <AttachedFiles ownerType="price" ownerId={i.price.priceId} label="فهرست قیمت تأمین‌کننده" />}
      {edit ? <PriceForm i={i} onClose={() => setEdit(false)} onDone={() => { setEdit(false); props.onChange(); }} />
        : can(me, 'prices.write') && <Button variant="secondary" className="mt-3" onClick={() => setEdit(true)}>{i.price ? 'قیمت تازه' : 'گذاشتن قیمت'}</Button>}
      {i.history.length > 1 && (
        <details className="mt-2 text-sm">
          <summary className="min-h-11 cursor-pointer py-2 text-muted">قیمت‌های پیشین</summary>
          <ul className="space-y-1">{i.history.slice(1).map((h, n) => <li key={n} className="text-muted">از {showDay(h.validFrom)}: نقدی {h.cashPriceRials != null ? <Money rials={h.cashPriceRials} /> : '—'}، تهاتری {h.barterPriceRials != null ? <Money rials={h.barterPriceRials} /> : '—'}</li>)}</ul>
        </details>
      )}
    </Card>
  );
}

function PriceForm(props: { i: Item; onClose: () => void; onDone: () => void }) {
  const p = props.i.price;
  const currencies = useCurrencies();
  const f = useForm({ cashPriceRials: p?.cashPriceRials ?? null as number | null, barterPriceRials: p?.barterPriceRials ?? null as number | null, discountPct: p ? String(p.maxDiscountBp / 100) : '0', validFrom: '', validUntil: '', currency: RIAL, cashFx: '', barterFx: '' });
  const cur = currencies.find((c) => c.code === f.values.currency);
  const [files, setFiles] = useState<File[]>([]);
  return (
    <form className="mt-3 space-y-3 rounded-ctl bg-sunken p-3" onSubmit={f.submit(async (v, key) => {
      const pctN = Number(v.discountPct.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace('٫', '.'));
      const fx = cur ? { currency: cur.code, cashPriceRials: toMinor(v.cashFx, cur.decimals), barterPriceRials: toMinor(v.barterFx, cur.decimals) } : { cashPriceRials: v.cashPriceRials, barterPriceRials: v.barterPriceRials };
      const r = await post<{ id: number }>('prices.set', { id: props.i.id }, { ...fx, maxDiscountBp: Math.round(pctN * 100), validFrom: v.validFrom || undefined, validUntil: v.validUntil || undefined }, key);
      await uploadAll('price', r.id, files, 'price_sheet');
      props.onDone();
    })}>
      {currencies.length > 0 && <Field label="واحد پول"><Select value={f.values.currency} onChange={(v) => f.set('currency', v)} options={[{ value: RIAL, label: 'تومان' }, ...currencies.map((c) => ({ value: c.code, label: c.name }))]} /></Field>}
      {cur ? <>
        <Field label={`قیمت نقدی (${cur.name})`} hint="هر روز با نرخ همان روز به تومان حساب می‌شود." error={f.errors.cashPriceRials}><Input value={f.values.cashFx} onChange={(v) => f.set('cashFx', v)} inputMode="decimal" dir="ltr" /></Field>
        <Field label={`قیمت تهاتری (${cur.name})`} error={f.errors.barterPriceRials}><Input value={f.values.barterFx} onChange={(v) => f.set('barterFx', v)} inputMode="decimal" dir="ltr" /></Field>
      </> : <>
        <Field label="قیمت نقدی" error={f.errors.cashPriceRials}><MoneyInput rials={f.values.cashPriceRials} onChange={(v) => f.set('cashPriceRials', v)} /></Field>
        <Field label="قیمت تهاتری" error={f.errors.barterPriceRials}><MoneyInput rials={f.values.barterPriceRials} onChange={(v) => f.set('barterPriceRials', v)} /></Field>
      </>}
      <Field label="سقف تخفیف بدون تأیید (٪)" error={f.errors.maxDiscountBp}><Input value={f.values.discountPct} onChange={(v) => f.set('discountPct', v)} inputMode="decimal" dir="ltr" /></Field>
      <Field label="از تاریخ" error={f.errors.validFrom}><DateField value={f.values.validFrom} onChange={(v) => f.set('validFrom', v)} /></Field>
      <Field label="تا تاریخ" error={f.errors.validUntil}><DateField optional value={f.values.validUntil} onChange={(v) => f.set('validUntil', v)} /></Field>
      <AttachPicker files={files} onChange={setFiles} label="پیوست فهرست قیمت تأمین‌کننده" hint="عکس یا پی‌دی‌اف برگه‌ای که این قیمت از آن آمده." />
      <FormError message={f.errors.form} />
      <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
    </form>
  );
}
