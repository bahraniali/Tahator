/**
 * Options of a catalog item (رنگ، ابعاد، برند…): each option moves the price by a percentage; the quote menu offers one per group.
 *
 * Rules: loads only when opened; switching an option off has an undo; only catalog.write sees the form, and the server checks again.
 * Never: deletes an option (old quotes keep its text).
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Badge, Button, ErrorBox, Field, FormError, Input, Skeleton, useForm, useLoad, useToast } from './ui.tsx';
import { UI_LABEL } from '../../../shared/glossary.ts';

interface Opt { id: number; groupName: string; label: string; deltaBp: number; active: boolean }

const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 2 });
const num = (s: string) => Number(s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace('٫', '.').replace('−', '-'));

export function OfferingOptions(props: { offeringId: number; canEdit: boolean }) {
  const q = useLoad(() => get<Opt[]>('options.list', { id: props.offeringId }), [props.offeringId]);
  const toast = useToast();
  const f = useForm({ groupName: '', label: '', deltaPct: '0' });
  const toggle = async (o: Opt) => {
    try {
      await post('options.active', { id: o.id }, { active: !o.active });
      q.reload();
      toast({ tone: 'ok', text: o.active ? `«${o.label}» خاموش شد.` : `«${o.label}» روشن شد.`, undo: async () => { await post('options.active', { id: o.id }, { active: o.active }); q.reload(); } });
    } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
  };
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={2} />;
  return (
    <div className="space-y-2 text-sm">
      {q.data.length === 0 ? <p className="text-muted">گزینه‌ای ندارد؛ در منو همان یک قیمت را دارد.</p> : (
        <ul className="divide-y divide-line">
          {q.data.map((o) => (
            <li key={o.id} className="flex min-h-11 items-center justify-between gap-2">
              <span className={o.active ? '' : 'text-muted line-through'}>{o.groupName}: {o.label} {o.deltaBp ? <Badge tone="neutral">{o.deltaBp > 0 ? '+' : '−'}{fa(Math.abs(o.deltaBp) / 100)}٪</Badge> : null}</span>
              {props.canEdit && <button type="button" className="min-h-11 px-2 text-xs text-brand" onClick={() => void toggle(o)}>{o.active ? 'خاموش' : 'روشن'}</button>}
            </li>
          ))}
        </ul>
      )}
      {props.canEdit && (
        <form aria-label="گزینهٔ تازه" className="space-y-2 rounded-ctl bg-sunken p-3" onSubmit={f.submit(async (v, key) => {
          await post('options.add', { id: props.offeringId }, { groupName: v.groupName, label: v.label, deltaBp: Math.round(num(v.deltaPct || '0') * 100) }, key);
          f.setValues({ ...v, label: '', deltaPct: '0' });
          q.reload();
        })}>
          <div className="grid grid-cols-2 gap-2">
            <Field label="گروه" error={f.errors.groupName}><Input value={f.values.groupName} onChange={(v) => f.set('groupName', v)} placeholder="رنگ" /></Field>
            <Field label="گزینه" error={f.errors.label}><Input value={f.values.label} onChange={(v) => f.set('label', v)} placeholder="سفید" /></Field>
          </div>
          <Field label="اثر بر قیمت (٪)" hint="مثلاً ۱۰ یعنی ده درصد گران‌تر، -۵ یعنی پنج درصد ارزان‌تر" error={f.errors.deltaBp}><Input value={f.values.deltaPct} onChange={(v) => f.set('deltaPct', v)} inputMode="decimal" dir="ltr" /></Field>
          <FormError message={f.errors.form} />
          <Button type="submit" variant="secondary" busy={f.busy}>{UI_LABEL.add}</Button>
        </form>
      )}
    </div>
  );
}

/** The options behind a «گزینه‌ها» fold, loaded the first time it opens. */
export function OptionsFold(props: { offeringId: number; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-1" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="min-h-11 cursor-pointer py-2 text-sm text-brand">گزینه‌ها (رنگ، ابعاد…)</summary>
      {open && <OfferingOptions offeringId={props.offeringId} canEdit={props.canEdit} />}
    </details>
  );
}
