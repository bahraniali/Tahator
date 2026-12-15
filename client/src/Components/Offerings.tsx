/**
 * The supplier catalog's shared parts (decision 0046): an item card, the «قلم تازه» form whose name comes from the category table,
 * and grouping by top category; used on «کاتالوگ تأمین‌کنندگان» and on a supplier's own page.
 *
 * Rules: an item is named by its category item plus an optional spec, never free text; taking an item off is undone from the toast
 *        or from «برداشته‌شده‌ها»; a package lists its goods and service lines separately.
 * Never: hides that a package contains services; decides a permission (the server checks catalog.write).
 */
import { useState, type ReactNode } from 'react';
import { Files } from './Files.tsx';
import { OptionsFold } from './OfferingOptions.tsx';
import { post } from '../lib/api.ts';
import { Badge, Button, Card, Dialog, Field, FormError, Input, MetaRow, Money, MoneyInput, Select, useForm } from './ui.tsx';
import { CategoryPicker } from './CategoryPicker.tsx';
import { Icon } from '../lib/icons.tsx';
import { LINE_KIND_LABEL, OFFERING_KIND_LABEL, UI_LABEL, REVIEW_STATUS_LABEL } from '../../../shared/glossary.ts';
import { PartyPicker } from './QuickCreate.tsx';

interface Line { id?: number; lineKind: 'goods' | 'service'; title: string; priceRials: number }
export interface Offering { id: number; supplierPartyId: number; supplierName: string; category: string; groupName: string; title: string; kind: string; unit: string | null; cashPriceRials: number | null; barterPriceRials: number | null; monthlyCapacity: number | null; region: string | null; active: boolean; lines: Line[]; reviewStatus?: string }

/** Items grouped by their top category, in the order of the category table. */
export function groupOfferings(list: Offering[]): { name: string; items: Offering[] }[] {
  const out: { name: string; items: Offering[] }[] = [];
  for (const o of list) {
    const g = out.find((x) => x.name === o.groupName);
    if (g) g.items.push(o); else out.push({ name: o.groupName, items: [o] });
  }
  return out;
}

/** One catalog item: name, supplier (unless on its own page), prices, package lines, photos, options and an optional action. */
export function OfferingCard(props: { o: Offering; canEdit: boolean; showSupplier?: boolean; action?: ReactNode }) {
  const o = props.o;
  return (
    <li className="rounded-card border border-line bg-surface p-3">
      <div className="flex items-start justify-between gap-2">
        <div><p className="font-medium">{o.title}</p><MetaRow items={[props.showSupplier !== false && { icon: 'parties', text: o.supplierName }, o.category !== o.groupName && { icon: 'category', label: 'دسته', text: o.category }, !!o.region && { icon: 'place', label: 'منطقه', text: o.region }]} /></div>
        <span className="flex flex-wrap justify-end gap-1">{o.reviewStatus && o.reviewStatus !== 'ok' && <Badge tone={o.reviewStatus === 'rejected' ? 'bad' : 'warn'}>{REVIEW_STATUS_LABEL[o.reviewStatus]}</Badge>}<Badge tone={o.kind === 'package' ? 'brand' : 'neutral'}>{OFFERING_KIND_LABEL[o.kind]}</Badge></span>
      </div>
      <p className="mt-2 text-sm"><span className="text-muted">نقدی</span> <Money rials={o.cashPriceRials} /> · <span className="text-muted">تهاتری</span> <Money rials={o.barterPriceRials} />{o.unit && <span className="text-muted"> / {o.unit}</span>}</p>
      {o.lines.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-sm">
          {o.lines.map((l) => <li key={l.id} className="flex justify-between gap-2"><span>{LINE_KIND_LABEL[l.lineKind]}: {l.title}</span><Money rials={l.priceRials} /></li>)}
        </ul>
      )}
      <details className="mt-2">
        <summary className="min-h-11 cursor-pointer py-2 text-sm text-brand">عکس و پیوست</summary>
        <Files ownerType="offering" ownerId={o.id} title="عکس‌های این قلم" canUpload={props.canEdit} />
      </details>
      <OptionsFold offeringId={o.id} canEdit={props.canEdit} />
      {props.action}
    </li>
  );
}

export function NewOffering(props: { open: boolean; supplierPartyId?: number; onClose: () => void; onDone: () => void }) {
  const f = useForm({ supplierPartyId: props.supplierPartyId ? String(props.supplierPartyId) : '', categoryId: '', spec: '', kind: 'goods', unit: '', cashPriceRials: null as number | null, barterPriceRials: null as number | null, region: '', lines: [] as Line[] });
  const [line, setLine] = useState<{ lineKind: 'goods' | 'service'; title: string; priceRials: number | null }>({ lineKind: 'goods', title: '', priceRials: null });
  const addLine = () => {
    if (!line.title.trim() || !line.priceRials) return;
    f.set('lines', [...f.values.lines, { lineKind: line.lineKind, title: line.title.trim(), priceRials: line.priceRials }]);
    setLine({ lineKind: line.lineKind, title: '', priceRials: null });
  };
  const isPackage = f.values.kind === 'package';
  return (
    <Dialog open={props.open} onClose={props.onClose} title="قلم تازهٔ کاتالوگ">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('offerings.create', {}, { ...v, supplierPartyId: Number(v.supplierPartyId), categoryId: Number(v.categoryId) || undefined, cashPriceRials: v.cashPriceRials ?? undefined, barterPriceRials: v.barterPriceRials ?? undefined, lines: isPackage ? v.lines : [] }, key);
        f.reset(); props.onDone();
      })}>
        {!props.supplierPartyId && <Field label="تأمین‌کننده یا پیمانکار" error={f.errors.supplierPartyId}><PartyPicker active={props.open} roles={['supplier', 'service_provider']} value={f.values.supplierPartyId} onChange={(v) => f.set('supplierPartyId', v)} /></Field>}
        <Field label="نوع" error={f.errors.kind}><Select value={f.values.kind} onChange={(v) => f.set('kind', v)} options={Object.entries(OFFERING_KIND_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="قلم (از دسته‌بندی‌های تنظیمات)" error={f.errors.category || f.errors.categoryId}><CategoryPicker value={f.values.categoryId} kind={f.values.kind === 'package' ? undefined : f.values.kind as 'goods'} onChange={(id, node) => { f.set('categoryId', id); if (!f.values.unit && node?.units[0]) f.set('unit', node.units[0]); }} /></Field>
        <Field label="مشخصات (اختیاری)" hint="نام قلم از دسته‌بندی می‌آید؛ اینجا فقط جزئیات، مثل سایز ۱۴ یا ۲۰۰ تن." error={f.errors.title}><Input value={f.values.spec} onChange={(v) => f.set('spec', v)} /></Field>
        {!isPackage && <>
          <Field label="واحد"><Input value={f.values.unit} onChange={(v) => f.set('unit', v)} placeholder="دستگاه، تن، متر مربع…" /></Field>
          <Field label="قیمت نقدی" error={f.errors.cashPriceRials}><MoneyInput rials={f.values.cashPriceRials} onChange={(v) => f.set('cashPriceRials', v)} /></Field>
        </>}
        <Field label="قیمت تهاتری" error={f.errors.barterPriceRials} hint={isPackage ? 'خالی = جمع اقلام' : undefined}><MoneyInput rials={f.values.barterPriceRials} onChange={(v) => f.set('barterPriceRials', v)} /></Field>
        <Field label="منطقه فعالیت"><Input value={f.values.region} onChange={(v) => f.set('region', v)} /></Field>
        {isPackage && (
          <Card title="اقلام بسته">
            {f.errors.lines && <p className="mb-2 text-sm text-bad">{f.errors.lines}</p>}
            <ul className="mb-2 space-y-1 text-sm">
              {f.values.lines.map((l, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span>{LINE_KIND_LABEL[l.lineKind]}: {l.title}</span>
                  <span className="flex items-center"><Money rials={l.priceRials} /> <button type="button" className="ms-2 flex min-h-11 items-center gap-1 px-1 text-bad" onClick={() => f.set('lines', f.values.lines.filter((_, j) => j !== i))}><Icon of="remove" size="badge" />{UI_LABEL.remove}</button></span>
                </li>
              ))}
            </ul>
            <div className="grid gap-2">
              <Select value={line.lineKind} onChange={(v) => setLine({ ...line, lineKind: v as 'goods' })} options={Object.entries(LINE_KIND_LABEL).map(([value, label]) => ({ value, label }))} />
              <Input value={line.title} onChange={(v) => setLine({ ...line, title: v })} placeholder="چیلر ۲۰۰ تن، نصب و راه‌اندازی…" />
              <MoneyInput rials={line.priceRials} onChange={(v) => setLine({ ...line, priceRials: v })} />
              <Button variant="secondary" onClick={addLine}>افزودن قلم</Button>
            </div>
          </Card>
        )}
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}
