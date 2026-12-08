/**
 * The case's request-for-quotes tab (purchase and barter, decision 0032): the requests of the case, one per need card, and a new one
 * for an open card (its title and quantity filled from the card; items split into goods and services; invited suppliers).
 *
 * Rules: at least one item and one invited supplier; a barter request is always for a card; the comparison lives on its own page.
 */
import { useState } from 'react';
import { get, post } from '../../lib/api.ts';
import { Link } from '../../lib/router.tsx';
import { Badge, DateField, Button, Card, Empty, ErrorBox, Field, FormError, Input, Select, Skeleton, StatusPill, useForm, useLoad } from '../../Components/ui.tsx';
import { LINE_KIND_LABEL, NEED_MODE_LABEL, UI_LABEL } from '../../../../shared/glossary.ts';
import { Icon } from '../../lib/icons.tsx';
import { can, useMe } from '../../main.tsx';
import type { CaseData } from '../CaseShow.tsx';
import { useDeal } from './DealPanel.tsx';

interface Item { title: string; lineKind: 'goods' | 'service'; quantity: number; unit?: string }

export function RfqPanel(props: { c: CaseData; onChange: () => void }) {
  const me = useMe();
  const q = useDeal(props.c.id);
  const [making, setMaking] = useState(false);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={3} />;
  const rfqs = q.data.rfqs;
  const isBarter = props.c.kind === 'barter';
  // a card can get a request when it is open and has none open or won
  const free = props.c.needs.filter((n) => n.status === 'open' && !n.awardedQuoteId && !rfqs.some((r) => r.needId === n.id && r.status === 'open'));
  const canMake = can(me, 'procurement.write') && props.c.phase !== 'monitoring' && (isBarter ? free.length > 0 : rfqs.every((r) => r.status !== 'open') || free.length > 0);
  return (
    <div className="space-y-3">
      {rfqs.length === 0 && !making && <Empty icon="requests" title="هنوز استعلامی نیست" />}
      {rfqs.length > 0 && (
        <Card title="استعلام‌ها">
          <ul className="divide-y divide-line">{rfqs.map((r) => (
            <li key={r.id}><Link to={`/rfqs/${r.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span><span className="font-medium text-brand">{r.title}</span>{r.needTitle && <span className="text-muted"> · {r.needTitle}</span>}</span>
              <span className="flex items-center gap-1"><Badge tone="brand">{NEED_MODE_LABEL[r.mode] ?? r.mode}</Badge><span className="num text-muted">{r.quoted.toLocaleString('fa-IR')}/{r.invited.toLocaleString('fa-IR')}</span>
                <StatusPill status={r.status === 'open' ? 'open' : 'done'} label={r.status === 'open' ? 'باز' : 'برنده انتخاب شد'} /></span>
            </Link></li>))}</ul>
        </Card>
      )}
      {canMake && !making && <Button onClick={() => setMaking(true)}>استعلام تازه</Button>}
      {making && <NewRfq c={props.c} needs={free} onDone={() => { setMaking(false); q.reload(); props.onChange(); }} />}
    </div>
  );
}

function NewRfq(props: { c: CaseData; needs: CaseData['needs']; onDone: () => void }) {
  const parties = useLoad(() => get<{ id: number; name: string; roles: string[] }[]>('parties.list'));
  const first = props.needs[0];
  const fromNeed = (n: CaseData['needs'][number] | undefined) => ({ title: n?.title ?? '', items: n ? [{ title: n.title, lineKind: 'goods' as const, quantity: Math.max(1, parseInt(n.quantity ?? '', 10) || 1), unit: n.quantity?.replace(/^[\d.\s]+/, '') || undefined }] : [] as Item[] });
  const f = useForm({ needId: first ? String(first.id) : '', needByDay: '', supplierPartyIds: [] as number[], ...fromNeed(first) });
  const [item, setItem] = useState<Item>({ title: '', lineKind: 'goods', quantity: 1 });
  const suppliers = (parties.data ?? []).filter((p) => p.roles.includes('supplier') || p.roles.includes('service_provider'));
  const toggle = (id: number) => f.set('supplierPartyIds', f.values.supplierPartyIds.includes(id) ? f.values.supplierPartyIds.filter((x) => x !== id) : [...f.values.supplierPartyIds, id]);
  return (
    <Card title="استعلام تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('rfqs.create', { id: props.c.id }, { ...v, needId: v.needId ? Number(v.needId) : undefined, needByDay: v.needByDay || undefined }, key); props.onDone(); })}>
        {props.needs.length > 0 && (
          <Field label="برای کارت نیاز" error={f.errors.needId}>
            <Select id="rfq-need" value={f.values.needId} onChange={(id) => { const n = props.needs.find((x) => String(x.id) === id); f.setValues({ ...f.values, needId: id, ...fromNeed(n) }); }}
              placeholder={props.c.kind === 'barter' ? UI_LABEL.choose : 'بدون کارت'} options={props.needs.map((n) => ({ value: String(n.id), label: `${n.title} (${NEED_MODE_LABEL[n.mode] ?? n.mode})` }))} />
          </Field>
        )}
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
