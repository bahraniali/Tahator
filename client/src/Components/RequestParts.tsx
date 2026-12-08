/**
 * Parts of a request (decision 0030): choosing case experts by name, and the need card form (one item, barter, cash or both).
 *
 * Rules: experts are toggled from the real staff list the server gives (people acting as «کارشناس پرونده»), never assumed;
 * a need card asks only what the request phase knows: what, barter/cash, against what, how much (optional).
 * Never: a hidden default expert; a need card that hides its «against» choice when it matters.
 */
import { get } from '../lib/api.ts';
import { Button, Field, Input, MoneyInput, Segmented, Textarea, useLoad } from './ui.tsx';
import { CategoryPicker } from './CategoryPicker.tsx';
import { NEED_AGAINST_LABEL, NEED_MODE_LABEL } from '../../../shared/glossary.ts';
import { Icon } from '../lib/icons.tsx';

export interface Person { id: number; name: string }

/** Toggle buttons, one per possible expert (44 px each). */
export function ExpertsPicker(props: { value: number[]; onChange: (ids: number[]) => void; active?: boolean; error?: string }) {
  const list = useLoad(() => (props.active === false ? Promise.resolve([] as Person[]) : get<Person[]>('experts.options')), [props.active]);
  const toggle = (id: number) => props.onChange(props.value.includes(id) ? props.value.filter((x) => x !== id) : [...props.value, id]);
  return (
    <div role="group" aria-label="کارشناس پرونده">
      <span className="mb-1 block text-sm font-medium text-ink">کارشناس پرونده</span>
      {list.loading && !list.data && <p className="text-sm text-muted">در حال آوردن فهرست…</p>}
      {list.error && <p className="text-sm text-bad" role="alert">{list.error}</p>}
      {list.data && list.data.length === 0 && <p className="text-sm text-muted">هنوز کسی نقش «کارشناس پرونده» ندارد؛ در «کاربران» نقش را بدهید.</p>}
      <div className="flex flex-wrap gap-2">
        {(list.data ?? []).map((p) => {
          const on = props.value.includes(p.id);
          return (
            <button key={p.id} type="button" aria-pressed={on} onClick={() => toggle(p.id)}
              className={`press inline-flex min-h-11 items-center gap-1 rounded-full border px-4 text-sm ${on ? 'border-brand bg-brand-soft font-semibold text-brand' : 'border-line bg-surface text-ink'}`}>
              {on && <Icon of="done" size="badge" />}{p.name}
            </button>
          );
        })}
      </div>
      {props.error && <span className="mt-1 block text-sm text-bad" role="alert">{props.error}</span>}
    </div>
  );
}

export interface NeedForm { title: string; mode: string; against: string; categoryId: string; quantity: string; estValueRials: number | null; note: string }
export const emptyNeed = (mode = 'barter'): NeedForm => ({ title: '', mode, against: 'own_property', categoryId: '', quantity: '', estValueRials: null, note: '' });

/** What the server takes for a need card. */
export function needBody(n: NeedForm) {
  return {
    title: n.title, mode: n.mode, against: n.mode === 'cash' ? undefined : n.against, categoryId: n.categoryId ? Number(n.categoryId) : undefined,
    quantity: n.quantity || undefined, estValueRials: n.estValueRials ?? undefined, note: n.note || undefined,
  };
}

/** The fields of one need card; `full` adds category, quantity, value and note (the case page), the short form is for opening a request. */
export function NeedFields(props: { value: NeedForm; onChange: (n: NeedForm) => void; errors: Record<string, string | undefined>; full?: boolean; idPrefix: string }) {
  const n = props.value;
  const set = <K extends keyof NeedForm>(k: K, v: NeedForm[K]) => props.onChange({ ...n, [k]: v });
  return (
    <div className="space-y-3">
      <Field label="چه چیزی لازم دارد؟" error={props.errors.title} id={`${props.idPrefix}-title`}>
        <Input id={`${props.idPrefix}-title`} value={n.title} onChange={(v) => set('title', v)} placeholder="آسانسور ۸ نفره، دو دستگاه" />
      </Field>
      <div>
        <span className="mb-1 block text-sm font-medium text-ink">چطور؟</span>
        <Segmented label="تهاتری یا نقدی" active={n.mode} onChange={(k) => set('mode', k)} options={(['barter', 'cash', 'both'] as const).map((k) => ({ key: k, label: NEED_MODE_LABEL[k]! }))} />
        {props.errors.mode && <span className="mt-1 block text-sm text-bad" role="alert">{props.errors.mode}</span>}
      </div>
      {n.mode !== 'cash' && (
        <div>
          <span className="mb-1 block text-sm font-medium text-ink">در برابر چه؟</span>
          <Segmented label="در برابر چه" active={n.against} onChange={(k) => set('against', k)} options={(['own_property', 'other_asset'] as const).map((k) => ({ key: k, label: NEED_AGAINST_LABEL[k]! }))} />
        </div>
      )}
      {props.full && (
        <>
          <Field label="دسته (اختیاری)" error={props.errors.categoryId}><CategoryPicker value={n.categoryId} onChange={(id) => set('categoryId', id)} /></Field>
          <Field label="مقدار (اختیاری)" id={`${props.idPrefix}-qty`}><Input id={`${props.idPrefix}-qty`} value={n.quantity} onChange={(v) => set('quantity', v)} placeholder="۲ دستگاه، ۴۰ تن، …" /></Field>
          <Field label="ارزش تقریبی (اختیاری)" error={props.errors.estValueRials} id={`${props.idPrefix}-value`}><MoneyInput id={`${props.idPrefix}-value`} rials={n.estValueRials} onChange={(v) => set('estValueRials', v)} /></Field>
          <Field label="توضیح (اختیاری)"><Textarea rows={2} value={n.note} onChange={(v) => set('note', v)} /></Field>
        </>
      )}
    </div>
  );
}

/** A small «remove» button in a list of new need cards. */
export function RemoveButton(props: { onClick: () => void; label: string }) {
  return <Button variant="ghost" onClick={props.onClick}><Icon of="remove" size="badge" />{props.label}</Button>;
}
