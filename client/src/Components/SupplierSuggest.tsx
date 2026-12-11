/**
 * The few suppliers that fit a need (at most three, from the server's suggestSuppliers) as tappable cards with why they fit, and every
 * other supplier through search or «+ طرف تازه» (owner, 0.6.1 feedback; decision 0039). Used by «قیمت بخواهید» (several) and «ثبت پیشنهاد» (one).
 *
 * Rules: the ranking and the reasons come from the server; the search list holds suppliers and service providers only; a supplier picked
 * from search shows as a removable chip.
 * Never: ranks or filters suppliers here; lists another party role.
 */
import { get } from '../lib/api.ts';
import { Icon, type IconName } from '../lib/icons.tsx';
import { Field, useLoad } from './ui.tsx';
import { PartyPicker, type PartyOpt } from './QuickCreate.tsx';

export interface SupplierFit { id: number; name: string; fit: 'item' | 'group'; place: 'same' | 'everywhere' | 'other' | 'unknown'; score: number | null; tier: string | null; reasons: { kind: 'item' | 'place' | 'score'; text: string }[] }

const REASON_ICON: Record<string, IconName> = { item: 'category', place: 'place', score: 'score' };

/** Suggested cards plus search; `value` holds the picked ids (one at most when `single`). */
export function SupplierChooser(props: { suggested: SupplierFit[]; value: number[]; onChange: (ids: number[]) => void; single?: boolean; exclude?: number[]; active?: boolean; emptyHint?: string }) {
  const all = useLoad(() => (props.active ?? true ? get<PartyOpt[]>('parties.list') : Promise.resolve([] as PartyOpt[])), [props.active ?? true]);
  const names = new Map((all.data ?? []).map((p) => [p.id, p.name]));
  const suggestedIds = new Set(props.suggested.map((s) => s.id));
  const extra = props.value.filter((id) => !suggestedIds.has(id));
  const toggle = (id: number) => props.onChange(props.value.includes(id) ? props.value.filter((x) => x !== id) : props.single ? [id] : [...props.value, id]);
  return (
    <div className="space-y-3">
      <div>
        <p className="mb-1.5 text-sm font-medium">پیشنهاد ما</p>
        {props.suggested.length === 0
          ? <p className="rounded-ctl bg-sunken p-3 text-sm text-muted">{props.emptyHint ?? 'تأمین‌کننده‌ای با همین حوزهٔ کار و منطقه پیدا نشد. از جستجو انتخاب کنید یا تازه بسازید.'}</p>
          : (
            <ul className="space-y-2" role="group" aria-label="تأمین‌کننده‌های پیشنهادی">
              {props.suggested.map((s) => {
                const on = props.value.includes(s.id);
                return (
                  <li key={s.id}>
                    <button type="button" role={props.single ? 'radio' : 'checkbox'} aria-checked={on} data-suggest={s.id} onClick={() => toggle(s.id)}
                      className={`press flex min-h-14 w-full items-start gap-3 rounded-card border p-3 text-start ${on ? 'border-brand bg-brand-soft' : 'border-line bg-surface'}`}>
                      <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border ${on ? 'border-brand bg-brand text-on-brand' : 'border-line'}`}>{on && <Icon of="selected" size="badge" />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{s.name}</span>
                        <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
                          {s.reasons.map((r) => <span key={r.kind} className="inline-flex items-center gap-1"><Icon of={REASON_ICON[r.kind] ?? 'category'} size="badge" />{r.text}</span>)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
      </div>
      <Field label={props.single ? 'یا تأمین‌کنندهٔ دیگر' : 'تأمین‌کنندهٔ دیگر'}>
        <PartyPicker active={props.active} searchable roles={['supplier', 'service_provider']} exclude={[...(props.exclude ?? []), ...props.value]} value=""
          placeholder="جستجو در همهٔ تأمین‌کننده‌ها" onChange={(v) => { if (Number(v)) toggle(Number(v)); }} onCreated={() => all.reload()} />
      </Field>
      {extra.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="انتخاب‌شده از جستجو">
          {extra.map((id) => (
            <li key={id}>
              <button type="button" onClick={() => toggle(id)} aria-label={`برداشتن ${names.get(id) ?? ''}`}
                className="press flex min-h-11 items-center gap-1.5 rounded-ctl border border-brand bg-brand-soft px-3 text-sm font-medium text-brand">
                {names.get(id) ?? '…'}<Icon of="close" size="badge" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
