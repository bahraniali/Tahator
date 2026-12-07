/**
 * What suppliers offer: goods, services, and packages of goods plus services (for example HVAC equipment with installation).
 *
 * Rules: a package lists its goods lines and its service lines separately, because they are delivered, approved and guaranteed differently;
 * cash price and barter price sit side by side so the barter premium is visible.
 * Never: hides that a package contains services.
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, Field, FormError, Input, Money, MoneyInput, PageHeader, Select, Skeleton, useForm, useLoad } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { OFFERING_KIND_LABEL } from '../../../shared/glossary.ts';
import { usePageData } from '../lib/page.ts';

interface Line { id?: number; lineKind: 'goods' | 'service'; title: string; priceRials: number }
interface Offering { id: number; supplierPartyId: number; supplierName: string; category: string; title: string; kind: string; unit: string | null; cashPriceRials: number | null; barterPriceRials: number | null; monthlyCapacity: number | null; region: string | null; lines: Line[] }

export function Catalog() {
  const me = useMe();
  const q = usePageData<Offering[]>();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <PageHeader title="کالا و خدمات" subtitle="آنچه تأمین‌کننده‌ها عرضه می‌کنند؛ بسته‌ها کالا و خدمت را جدا نشان می‌دهند."
        actions={can(me, 'catalog.write') ? <Button onClick={() => setOpen(true)}>ثبت کالا یا خدمت</Button> : undefined} />
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {!q.data && !q.error && <Skeleton />}
      {q.data && (q.data.length === 0 ? <Empty title="هنوز چیزی ثبت نشده" text="کالاها، خدمات و بسته‌های تأمین‌کننده‌ها را ثبت کنید تا در جورکردن پیشنهاد شوند." /> : (
        <ul className="grid gap-2 md:grid-cols-2">
          {q.data.map((o) => (
            <li key={o.id} className="rounded-card border border-line bg-surface p-3">
              <div className="flex items-start justify-between gap-2">
                <div><p className="font-medium">{o.title}</p><p className="text-sm text-muted">{o.supplierName}، {o.category}{o.region ? `، ${o.region}` : ''}</p></div>
                <Badge tone={o.kind === 'package' ? 'brand' : 'neutral'}>{OFFERING_KIND_LABEL[o.kind]}</Badge>
              </div>
              <p className="mt-2 text-sm">نقدی: <Money rials={o.cashPriceRials} />، تهاتری: <Money rials={o.barterPriceRials} /></p>
              {o.lines.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-sm">
                  {o.lines.map((l) => <li key={l.id} className="flex justify-between gap-2"><span>{l.lineKind === 'goods' ? 'کالا' : 'خدمت'}: {l.title}</span><Money rials={l.priceRials} /></li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      ))}
      <NewOffering open={open} onClose={() => setOpen(false)} onDone={() => { setOpen(false); q.reload(); }} />
    </div>
  );
}

function NewOffering(props: { open: boolean; onClose: () => void; onDone: () => void }) {
  const parties = useLoad(() => (props.open ? get<{ id: number; name: string; roles: string[] }[]>('parties.list') : Promise.resolve([])), [props.open]);
  const f = useForm({ supplierPartyId: '', category: '', title: '', kind: 'goods', unit: '', cashPriceRials: null as number | null, barterPriceRials: null as number | null, region: '', lines: [] as Line[] });
  const [line, setLine] = useState<{ lineKind: 'goods' | 'service'; title: string; priceRials: number | null }>({ lineKind: 'goods', title: '', priceRials: null });
  const addLine = () => {
    if (!line.title.trim() || !line.priceRials) return;
    f.set('lines', [...f.values.lines, { lineKind: line.lineKind, title: line.title.trim(), priceRials: line.priceRials }]);
    setLine({ lineKind: line.lineKind, title: '', priceRials: null });
  };
  const isPackage = f.values.kind === 'package';
  return (
    <Dialog open={props.open} onClose={props.onClose} title="ثبت کالا یا خدمت">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('offerings.create', {}, { ...v, supplierPartyId: Number(v.supplierPartyId), cashPriceRials: v.cashPriceRials ?? undefined, barterPriceRials: v.barterPriceRials ?? undefined, lines: isPackage ? v.lines : [] }, key);
        f.reset(); props.onDone();
      })}>
        <Field label="تأمین‌کننده یا پیمانکار" error={f.errors.supplierPartyId}><Select value={f.values.supplierPartyId} onChange={(v) => f.set('supplierPartyId', v)} placeholder="انتخاب کنید" options={(parties.data ?? []).filter((p) => p.roles.includes('supplier') || p.roles.includes('service_provider')).map((p) => ({ value: String(p.id), label: p.name }))} /></Field>
        <Field label="نوع" error={f.errors.kind}><Select value={f.values.kind} onChange={(v) => f.set('kind', v)} options={Object.entries(OFFERING_KIND_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="دسته" error={f.errors.category} hint="مثلاً تأسیسات، آسانسور، نما"><Input value={f.values.category} onChange={(v) => f.set('category', v)} /></Field>
        <Field label="عنوان" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} /></Field>
        {!isPackage && <>
          <Field label="واحد" hint="مثلاً دستگاه، تن، متر مربع"><Input value={f.values.unit} onChange={(v) => f.set('unit', v)} /></Field>
          <Field label="قیمت نقدی" error={f.errors.cashPriceRials}><MoneyInput rials={f.values.cashPriceRials} onChange={(v) => f.set('cashPriceRials', v)} /></Field>
        </>}
        <Field label="قیمت تهاتری" error={f.errors.barterPriceRials} hint={isPackage ? 'خالی بگذارید تا جمع اقلام حساب شود.' : undefined}><MoneyInput rials={f.values.barterPriceRials} onChange={(v) => f.set('barterPriceRials', v)} /></Field>
        <Field label="منطقه فعالیت"><Input value={f.values.region} onChange={(v) => f.set('region', v)} /></Field>
        {isPackage && (
          <Card title="اقلام بسته">
            {f.errors.lines && <p className="mb-2 text-sm text-bad">{f.errors.lines}</p>}
            <ul className="mb-2 space-y-1 text-sm">
              {f.values.lines.map((l, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span>{l.lineKind === 'goods' ? 'کالا' : 'خدمت'}: {l.title}</span>
                  <span><Money rials={l.priceRials} /> <button type="button" className="ms-2 text-bad" onClick={() => f.set('lines', f.values.lines.filter((_, j) => j !== i))}>حذف</button></span>
                </li>
              ))}
            </ul>
            <div className="grid gap-2">
              <Select value={line.lineKind} onChange={(v) => setLine({ ...line, lineKind: v as 'goods' })} options={[{ value: 'goods', label: 'کالا' }, { value: 'service', label: 'خدمت' }]} />
              <Input value={line.title} onChange={(v) => setLine({ ...line, title: v })} placeholder="مثلاً چیلر ۲۰۰ تن یا نصب و راه‌اندازی" />
              <MoneyInput rials={line.priceRials} onChange={(v) => setLine({ ...line, priceRials: v })} />
              <Button variant="secondary" onClick={addLine}>افزودن قلم</Button>
            </div>
          </Card>
        )}
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}
