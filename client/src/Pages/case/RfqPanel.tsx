/**
 * The purchase case's request-for-quotes tab: create the request (items split into goods and services, invited suppliers),
 * then open the comparison page.
 *
 * Rules: at least one item and one invited supplier; the comparison lives on its own page so it can be shared by link.
 */
import { useState } from 'react';
import { get, post } from '../../lib/api.ts';
import { Link } from '../../lib/router.tsx';
import { DateField, Button, Card, Empty, ErrorBox, Field, FormError, Input, Select, Skeleton, useForm, useLoad } from '../../Components/ui.tsx';
import { LINE_KIND_LABEL, UI_LABEL } from '../../../../shared/glossary.ts';
import { Icon } from '../../lib/icons.tsx';
import { can, useMe } from '../../main.tsx';
import type { CaseData } from '../CaseShow.tsx';
import { useDeal } from './DealPanel.tsx';

interface Item { title: string; lineKind: 'goods' | 'service'; quantity: number; unit?: string }

export function RfqPanel(props: { c: CaseData; onChange: () => void }) {
  const me = useMe();
  const q = useDeal(props.c.id);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={3} />;
  if (q.data.rfqId) return <Card title="استعلام قیمت"><Link to={`/rfqs/${q.data.rfqId}`} className="flex min-h-11 items-center text-brand underline">مقایسه پیشنهادها</Link></Card>;
  if (props.c.stageKey !== 'rfq' || !can(me, 'procurement.write')) return <Empty icon="requests" title="هنوز استعلامی نیست" />;
  return <NewRfq caseId={props.c.id} onDone={() => { q.reload(); props.onChange(); }} />;
}

function NewRfq(props: { caseId: number; onDone: () => void }) {
  const parties = useLoad(() => get<{ id: number; name: string; roles: string[] }[]>('parties.list'));
  const f = useForm({ title: '', needByDay: '', items: [] as Item[], supplierPartyIds: [] as number[] });
  const [item, setItem] = useState<Item>({ title: '', lineKind: 'goods', quantity: 1 });
  const suppliers = (parties.data ?? []).filter((p) => p.roles.includes('supplier') || p.roles.includes('service_provider'));
  const toggle = (id: number) => f.set('supplierPartyIds', f.values.supplierPartyIds.includes(id) ? f.values.supplierPartyIds.filter((x) => x !== id) : [...f.values.supplierPartyIds, id]);
  return (
    <Card title="استعلام تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('rfqs.create', { id: props.caseId }, { ...v, needByDay: v.needByDay || undefined }, key); props.onDone(); })}>
        <Field label="عنوان" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} /></Field>
        <Field label="نیاز تا"><DateField optional value={f.values.needByDay} onChange={(v) => f.set('needByDay', v)} /></Field>
        <div>
          <p className="mb-1 text-sm font-medium">اقلام</p>
          {f.errors.items && <p className="mb-1 text-sm text-bad">{f.errors.items}</p>}
          <ul className="mb-2 space-y-1 text-sm">{f.values.items.map((it, i) => <li key={i} className="flex justify-between"><span>{LINE_KIND_LABEL[it.lineKind]}: {it.title} × {it.quantity.toLocaleString('fa-IR')}</span><button type="button" className="flex min-h-11 items-center gap-1 px-1 text-bad" onClick={() => f.set('items', f.values.items.filter((_, j) => j !== i))}><Icon of="remove" size="badge" />{UI_LABEL.remove}</button></li>)}</ul>
          <div className="grid gap-2 md:grid-cols-[8rem_1fr_6rem_auto]">
            <Select value={item.lineKind} onChange={(v) => setItem({ ...item, lineKind: v as 'goods' })} options={Object.entries(LINE_KIND_LABEL).map(([value, label]) => ({ value, label }))} />
            <Input value={item.title} onChange={(v) => setItem({ ...item, title: v })} placeholder="چیلر ۲۰۰ تن" />
            <Input value={String(item.quantity)} onChange={(v) => setItem({ ...item, quantity: Number(v) || 1 })} inputMode="numeric" dir="ltr" />
            <Button variant="secondary" onClick={() => { if (item.title.trim()) { f.set('items', [...f.values.items, item]); setItem({ ...item, title: '' }); } }}>{UI_LABEL.add}</Button>
          </div>
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">دعوت از</legend>
          {f.errors.supplierPartyIds && <p className="mb-1 text-sm text-bad">{f.errors.supplierPartyIds}</p>}
          <div className="flex flex-wrap gap-2">{suppliers.map((p) => <label key={p.id} className="flex min-h-11 items-center gap-2 rounded-ctl border border-line px-3 text-sm"><input type="checkbox" checked={f.values.supplierPartyIds.includes(p.id)} onChange={() => toggle(p.id)} />{p.name}</label>)}</div>
        </fieldset>
        <FormError message={f.errors.form} />
        <Button type="submit" busy={f.busy}>فرستادن استعلام</Button>
      </form>
    </Card>
  );
}
