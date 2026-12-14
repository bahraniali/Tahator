/**
 * The offer form: staff record an offer that came by phone, file or visit; a supplier sends its own from the portal. A second offer of the
 * same supplier is a new version and asks what changed (decision 0037).
 *
 * Rules: the property part is typed as a percent and sent as basis points; money is sent in rials.
 * Never: edits an earlier version; lets a portal user name another supplier (the server takes the supplier from the signed-in party).
 */
import { useState } from 'react';
import { post } from '../lib/api.ts';
import { AttachPicker, uploadAll } from './Attach.tsx';
import { Button, DateField, Dialog, Field, FormError, Input, MoneyInput, Select, Textarea, useForm } from './ui.tsx';
import { SupplierChooser, type SupplierFit } from './SupplierSuggest.tsx';
import { OFFER_SOURCE_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import type { IconName } from '../lib/icons.tsx';

const SOURCE_ICON: Record<string, IconName> = { phone: 'phone', file: 'upload', price_list: 'prices', visit: 'place' };

/** Record an offer that came by phone, file or visit; a second offer of the same supplier is a new version with its reason. */
export function OfferDialog(props: { needId: number; supplierPartyId?: number; revise: boolean; exclude?: number[]; portal?: boolean; suggested?: SupplierFit[]; onClose: () => void; onDone: () => void }) {
  const f = useForm({
    supplierPartyId: props.supplierPartyId ? String(props.supplierPartyId) : '', goodsRials: null as number | null, servicesRials: null as number | null, propertyPct: '',
    deliveryDays: '', scopeNote: '', source: props.portal ? 'portal' : 'phone', receivedOn: '', changeNote: '',
  });
  const v = f.values;
  const [files, setFiles] = useState<File[]>([]);
  return (
    <Dialog open onClose={props.onClose} title={props.revise ? 'نسخهٔ تازهٔ پیشنهاد' : 'ثبت پیشنهاد'}>
      <form className="space-y-3" onSubmit={f.submit(async (x, key) => {
        const r = await post<{ id: number }>(props.portal ? 'portal.offer' : 'needs.offer', { id: props.needId }, {
          supplierPartyId: props.portal ? undefined : Number(x.supplierPartyId) || undefined, goodsRials: x.goodsRials ?? 0, servicesRials: x.servicesRials ?? 0,
          propertyBp: Math.round((Number(x.propertyPct) || 0) * 100), deliveryDays: Number(x.deliveryDays) || 0, scopeNote: x.scopeNote || undefined,
          source: x.source, receivedOn: x.receivedOn || undefined, changeNote: x.changeNote || undefined,
        }, key);
        await uploadAll('offer', r.id, files, 'proforma');
        props.onDone();
      })}>
        {!props.portal && !props.supplierPartyId && (
          <fieldset className="space-y-1">
            <legend className="mb-1 text-sm font-medium">تأمین‌کننده</legend>
            <SupplierChooser single suggested={props.suggested ?? []} exclude={props.exclude} value={v.supplierPartyId ? [Number(v.supplierPartyId)] : []}
              onChange={(ids) => f.set('supplierPartyId', ids.length ? String(ids[ids.length - 1]) : '')} emptyHint="از جستجو انتخاب کنید یا تأمین‌کنندهٔ تازه بسازید." />
            {f.errors.supplierPartyId && <p className="text-sm text-bad" role="alert">{f.errors.supplierPartyId}</p>}
          </fieldset>
        )}
        <Field label="مبلغ کالا" error={f.errors.goodsRials}><MoneyInput rials={v.goodsRials} onChange={(x) => f.set('goodsRials', x)} /></Field>
        <Field label="مبلغ خدمت (نصب، اجرا)" error={f.errors.servicesRials}><MoneyInput rials={v.servicesRials} onChange={(x) => f.set('servicesRials', x)} /></Field>
        <Field label="چند درصد با ملک (تهاتر)" hint="صفر یعنی همه نقدی؛ ۱۰۰ یعنی همه با ملک" error={f.errors.propertyBp}><Input inputMode="decimal" value={v.propertyPct} onChange={(x) => f.set('propertyPct', x)} /></Field>
        <Field label="مدت تحویل (روز)" error={f.errors.deliveryDays}><Input inputMode="numeric" value={v.deliveryDays} onChange={(x) => f.set('deliveryDays', x)} /></Field>
        <Field label="شرح و شرایط (اختیاری)" error={f.errors.scopeNote}><Textarea value={v.scopeNote} onChange={(x) => f.set('scopeNote', x)} /></Field>
        {!props.portal && <>
          <Field label="از کجا رسید" error={f.errors.source}><Select value={v.source} onChange={(x) => f.set('source', x)} options={Object.entries(OFFER_SOURCE_LABEL).filter(([k]) => k !== 'portal').map(([value, label]) => ({ value, label, icon: SOURCE_ICON[value] }))} /></Field>
          <Field label="تاریخ رسیدن (اختیاری)" error={f.errors.receivedOn}><DateField optional value={v.receivedOn} onChange={(x) => f.set('receivedOn', x)} /></Field>
        </>}
        <AttachPicker files={files} onChange={setFiles} label="پیوست پیش‌فاکتور" hint="عکس یا PDF پیش‌فاکتور؛ سازنده هم وقتی پیشنهاد برایش فرستاده شود آن را می‌بیند." />
        {props.revise && <Field label="چه چیزی عوض شد" error={f.errors.changeNote}><Input value={v.changeNote} onChange={(x) => f.set('changeNote', x)} placeholder="مثلاً تخفیف ۵٪ پس از مذاکره" /></Field>}
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" icon="selected" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}
