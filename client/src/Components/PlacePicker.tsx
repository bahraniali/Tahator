/**
 * Province and city pickers with Iran's places in population order (decision 0048): Fars and Shiraz first chosen, search by typing,
 * and the city list follows the province.
 *
 * Rules: the list (shared/places.ts) is loaded only when a picker is shown, so it stays out of the first load; changing the province
 *        picks its biggest city; a value that is not in the list (an older free-text city) is kept and shown as it is.
 * Never: invents a place; asks for a place it could take from the map instead of letting the map fill these.
 */
import { useEffect, useState } from 'react';
import { Field, Select } from './ui.tsx';
import { Icon } from '../lib/icons.tsx';
import type { Province } from '../../../shared/places.ts';

let cache: Province[] | null = null;
/** The place list, loaded once. */
export function usePlaces(): Province[] | null {
  const [list, setList] = useState<Province[] | null>(cache);
  useEffect(() => {
    if (cache) return;
    let live = true;
    import('../../../shared/places.ts').then((m) => { cache = m.PROVINCES; if (live) setList(cache); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return list;
}

const opts = (names: string[], keep: string) => [...(keep && !names.includes(keep) ? [keep] : []), ...names].map((n) => ({ value: n, label: n }));

export function PlacePicker(props: { province: string; city: string; onChange: (v: { province: string; city: string }) => void; id?: string; errors?: { province?: string; city?: string }; cityOptional?: boolean }) {
  const places = usePlaces();
  const cities = places?.find((p) => p.name === props.province)?.cities ?? [];
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Field label="استان" error={props.errors?.province}>
        <Select id={props.id ? `${props.id}-province` : undefined} searchable value={props.province}
          options={opts(places?.map((p) => p.name) ?? [], props.province)}
          onChange={(v) => props.onChange({ province: v, city: places?.find((p) => p.name === v)?.cities[0] ?? '' })} />
      </Field>
      <Field label="شهر" error={props.errors?.city}>
        <Select id={props.id ? `${props.id}-city` : undefined} searchable value={props.city} placeholder={props.cityOptional ? 'همهٔ استان' : undefined}
          options={opts(cities, props.city)} onChange={(v) => props.onChange({ province: props.province, city: v })} />
      </Field>
    </div>
  );
}

/** Several provinces or cities where a party works («شیراز»، «استان بوشهر»); empty means everywhere. */
export function RegionPicker(props: { value: string[]; onChange: (v: string[]) => void; id?: string }) {
  const places = usePlaces();
  const options = (places ?? []).flatMap((p) => [{ value: p.name, label: `استان ${p.name}` }, ...p.cities.filter((c) => c !== p.name).map((c) => ({ value: c, label: `${c} · ${p.name}` }))])
    .filter((o) => !props.value.includes(o.value));
  return (
    <div className="space-y-2">
      {props.value.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {props.value.map((r) => (
            <button key={r} type="button" aria-label={`برداشتن ${r}`} onClick={() => props.onChange(props.value.filter((x) => x !== r))}
              className="press flex min-h-11 items-center gap-1.5 rounded-ctl border border-brand bg-brand-soft px-3 text-[15px] font-medium text-brand">
              {r}<Icon of="close" size="badge" />
            </button>
          ))}
        </div>
      )}
      <Select id={props.id} searchable value="" placeholder={props.value.length ? 'افزودن استان یا شهر دیگر' : 'همه‌جا (افزودن استان یا شهر)'} options={options}
        onChange={(v) => { if (v) props.onChange([...props.value, v]); }} />
    </div>
  );
}
RegionPicker.isPicker = true;

/** One province or city, for a place that is a single answer (where an offered thing is). */
export function CitySelect(props: { value: string; onChange: (v: string) => void; id?: string; placeholder?: string }) {
  const places = usePlaces();
  const options = (places ?? []).flatMap((p) => [{ value: p.name, label: `استان ${p.name}` }, ...p.cities.filter((c) => c !== p.name).map((c) => ({ value: c, label: `${c} · ${p.name}` }))]);
  if (props.value && !options.some((o) => o.value === props.value)) options.unshift({ value: props.value, label: props.value });
  return <Select id={props.id} searchable value={props.value} placeholder={props.placeholder ?? 'همه‌جا'} options={options} onChange={props.onChange} />;
}
