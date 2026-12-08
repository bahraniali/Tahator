/**
 * What suppliers offer: goods, services, and packages of goods plus services (for example HVAC equipment with installation).
 *
 * Rules: a package lists its goods lines and its service lines separately, because they are delivered, approved and guaranteed differently;
 * cash price and barter price sit side by side so the barter premium is visible.
 * Never: hides that a package contains services.
 */
import { useState } from 'react';
import { Files } from '../Components/Files.tsx';
import { OptionsFold } from '../Components/OfferingOptions.tsx';
import { post } from '../lib/api.ts';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, Field, FormError, Input, MetaRow, Money, MoneyInput, PageHeader, Select, Skeleton, useForm } from '../Components/ui.tsx';
import { useQuery } from '../lib/router.tsx';
import { CategoryPicker } from '../Components/CategoryPicker.tsx';
import { Icon } from '../lib/icons.tsx';
import { can, useMe } from '../main.tsx';
import { LINE_KIND_LABEL, NAV_LABEL, OFFERING_KIND_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { usePageData } from '../lib/page.ts';
import { PartyPicker } from '../Components/QuickCreate.tsx';

interface Line { id?: number; lineKind: 'goods' | 'service'; title: string; priceRials: number }
interface Offering { id: number; supplierPartyId: number; supplierName: string; category: string; title: string; kind: string; unit: string | null; cashPriceRials: number | null; barterPriceRials: number | null; monthlyCapacity: number | null; region: string | null; lines: Line[] }

export function Catalog() {
  const me = useMe();
  const q = usePageData<Offering[]>();
  const [open, setOpen] = useState(useQuery('new') === '1');
  return (
    <div>
      <PageHeader title={NAV_LABEL.catalog}
        actions={can(me, 'catalog.write') ? <Button onClick={() => setOpen(true)}>کالا یا خدمت تازه</Button> : undefined} />
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {!q.data && !q.error && <Skeleton />}
      {q.data && (q.data.length === 0 ? <Empty icon="catalog" title="چیزی ثبت نشده" /> : (
        <ul className="grid gap-2 md:grid-cols-2">
          {q.data.map((o) => (
            <li key={o.id} className="rounded-card border border-line bg-surface p-3">
              <div className="flex items-start justify-between gap-2">
                <div><p className="font-medium">{o.title}</p><MetaRow items={[{ icon: 'parties', text: o.supplierName }, { icon: 'category', label: 'دسته', text: o.category }, !!o.region && { icon: 'place', label: 'منطقه', text: o.region }]} /></div>
                <Badge tone={o.kind === 'package' ? 'brand' : 'neutral'}>{OFFERING_KIND_LABEL[o.kind]}</Badge>
              </div>
              <p className="mt-2 text-sm"><span className="text-muted">نقدی</span> <Money rials={o.cashPriceRials} /> · <span className="text-muted">تهاتری</span> <Money rials={o.barterPriceRials} /></p>
              {o.lines.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-sm">
                  {o.lines.map((l) => <li key={l.id} className="flex justify-between gap-2"><span>{LINE_KIND_LABEL[l.lineKind]}: {l.title}</span><Money rials={l.priceRials} /></li>)}
                </ul>
              )}
              <details className="mt-2">
                <summary className="min-h-11 cursor-pointer py-2 text-sm text-brand">عکس و پیوست</summary>
                <Files ownerType="offering" ownerId={o.id} title="عکس‌های این قلم" canUpload={can(me, 'catalog.write')} />
              </details>
              <OptionsFold offeringId={o.id} canEdit={can(me, 'catalog.write')} />
            </li>
          ))}
        </ul>
      ))}
      <NewOffering open={open} onClose={() => setOpen(false)} onDone={() => { setOpen(false); q.reload(); }} />
    </div>
  );
}

function NewOffering(props: { open: boolean; onClose: () => void; onDone: () => void }) {
  const f = useForm({ supplierPartyId: '', categoryId: '', title: '', kind: 'goods', unit: '', cashPriceRials: null as number | null, barterPriceRials: null as number | null, region: '', lines: [] as Line[] });
  const [line, setLine] = useState<{ lineKind: 'goods' | 'service'; title: string; priceRials: number | null }>({ lineKind: 'goods', title: '', priceRials: null });
  const addLine = () => {
    if (!line.title.trim() || !line.priceRials) return;
    f.set('lines', [...f.values.lines, { lineKind: line.lineKind, title: line.title.trim(), priceRials: line.priceRials }]);
    setLine({ lineKind: line.lineKind, title: '', priceRials: null });
  };
  const isPackage = f.values.kind === 'package';
  return (
    <Dialog open={props.open} onClose={props.onClose} title="کالا یا خدمت تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('offerings.create', {}, { ...v, supplierPartyId: Number(v.supplierPartyId), categoryId: Number(v.categoryId) || undefined, cashPriceRials: v.cashPriceRials ?? undefined, barterPriceRials: v.barterPriceRials ?? undefined, lines: isPackage ? v.lines : [] }, key);
        f.reset(); props.onDone();
      })}>
        <Field label="تأمین‌کننده یا پیمانکار" error={f.errors.supplierPartyId}><PartyPicker active={props.open} roles={['supplier', 'service_provider']} value={f.values.supplierPartyId} onChange={(v) => f.set('supplierPartyId', v)} /></Field>
        <Field label="نوع" error={f.errors.kind}><Select value={f.values.kind} onChange={(v) => f.set('kind', v)} options={Object.entries(OFFERING_KIND_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="دسته" error={f.errors.category}><CategoryPicker value={f.values.categoryId} kind={f.values.kind === 'package' ? undefined : f.values.kind as 'goods'} onChange={(id, node) => { f.set('categoryId', id); if (!f.values.unit && node?.units[0]) f.set('unit', node.units[0]); }} /></Field>
        <Field label="عنوان" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} /></Field>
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
