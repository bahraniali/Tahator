/**
 * «پروژه تازه» as a step-by-step guide on the phone: name and place, builder and landowner, permit and dates, floors, the floor table
 * of units, the shared spaces («مشاعات»), then a review; one question per screen, «بازگشت» keeps everything, and an unfinished guide is
 * kept on this device.
 *
 * Rules: the floor table is generated from floors × units per floor with a default area, price per m², parking spaces and storerooms
 *        (each with its price), then each unit can be changed by tap and floors added above or below; a unit's value is area × price per m²
 *        + its parking spaces and storerooms until someone types a value by hand; a unit belongs to the builder or (tap) to the landowner;
 *        everything is saved in one go by the server, which checks it.
 * A builder on the portal uses the same guide for its own project (decision 0048): it is the builder, the landowner is told to the expert,
 * and the project waits «منتظر بررسی» until an expert approves it.
 * Never: saves a half-made project; keeps a draft anywhere but this device's storage.
 */
import { useEffect, useState } from 'react';
import { post } from '../lib/api.ts';
import { navigate } from '../lib/router.tsx';
import { Badge, Button, Card, Chips, DateField, Field, FormError, Input, MoneyInput, PageHeader, Stepper, WizardFooter } from '../Components/ui.tsx';
import { FloorPlan } from '../Components/FloorPlan.tsx';
import { PartyPicker } from '../Components/QuickCreate.tsx';
import { formatToman } from '../../../shared/money.ts';
import { useMe } from '../main.tsx';
import { AMENITY_OPTIONS, PLACE_DEFAULT, UI_LABEL, UNIT_EXTRA_LABEL } from '../../../shared/glossary.ts';
import { PlacePicker } from '../Components/PlacePicker.tsx';
import { MapPicker } from '../Components/MapPicker.tsx';

interface Unit { floor: number; title: string; areaM2: string; baseValueRials: number; landowner: boolean; parkingCount: number; storageCount: number; byHand?: boolean }
interface Draft {
  name: string; province: string; city: string; lat: number | null; lng: number | null; address: string; builderPartyId: string; landownerPartyId: string; permitNo: string; supervisor: string; progressPct: string; plannedDeliveryDay: string;
  fromFloor: string; toFloor: string; perFloor: string; areaM2: string; priceM2Rials: number | null;
  parkingPer: string; parkingPriceRials: number | null; storagePer: string; storagePriceRials: number | null; units: Unit[]; amenities: string[];
}

const KEY = 'tahator.projectWizard';
const STEPS = ['نام و جا', 'سازنده', 'پروانه', 'طبقه‌ها', 'واحدها', UNIT_EXTRA_LABEL.amenities, 'مرور'];
const blank: Draft = {
  name: '', province: PLACE_DEFAULT.province, city: PLACE_DEFAULT.city, lat: null, lng: null, address: '', builderPartyId: '', landownerPartyId: '', permitNo: '', supervisor: '', progressPct: '0', plannedDeliveryDay: '', fromFloor: '1', toFloor: '5', perFloor: '2',
  areaM2: '100', priceM2Rials: null, parkingPer: '1', parkingPriceRials: null, storagePer: '1', storagePriceRials: null, units: [], amenities: [],
};
const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 2 });
const num = (s: string) => Number(s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace('٫', '.'));
const count = (s: string) => { const n = Math.trunc(num(s)); return Number.isFinite(n) && n >= 0 && n <= 20 ? n : 0; };

/** A unit's value from the project's prices: area × price per m² + parking spaces + storerooms (0 when nothing is priced). */
export function unitValue(d: Pick<Draft, 'priceM2Rials' | 'parkingPriceRials' | 'storagePriceRials'>, u: Pick<Unit, 'areaM2' | 'parkingCount' | 'storageCount'>): number {
  const area = num(u.areaM2);
  return (d.priceM2Rials && area > 0 ? Math.round(d.priceM2Rials * area) : 0) + u.parkingCount * (d.parkingPriceRials ?? 0) + u.storageCount * (d.storagePriceRials ?? 0);
}

function generate(d: Draft): Unit[] {
  const from = Math.trunc(num(d.fromFloor)); const to = Math.trunc(num(d.toFloor)); const per = Math.trunc(num(d.perFloor)); const area = num(d.areaM2);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || per < 1 || per > 20 || to - from > 100) return [];
  const out: Unit[] = [];
  let n = 0;
  for (let f = from; f <= to; f += 1) for (let i = 0; i < per; i += 1) {
    n += 1;
    const u = { floor: f, title: `واحد ${fa(n)}`, areaM2: Number.isFinite(area) && area > 0 ? String(area) : '', landowner: false, parkingCount: count(d.parkingPer), storageCount: count(d.storagePer), baseValueRials: 0 };
    out.push({ ...u, baseValueRials: unitValue(d, u) });
  }
  return out;
}

export function ProjectWizard() {
  const me = useMe();
  const portal = me.kind === 'party';
  const [d, setD] = useState<Draft>(() => {
    try {
      const x = { ...blank, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } as Draft;
      // a draft kept by an older version has units without parking and storerooms
      return { ...x, amenities: Array.isArray(x.amenities) ? x.amenities : [], units: (x.units ?? []).map((u) => ({ ...u, parkingCount: u.parkingCount ?? 0, storageCount: u.storageCount ?? 0 })) };
    } catch { return blank; }
  });
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ form?: string; field?: string }>({});
  const [other, setOther] = useState('');
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(d)); }, [d]);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const ready = [d.name.trim().length >= 2, portal || !!d.builderPartyId, true, generate(d).length > 0 || d.units.length > 0, d.units.length > 0, true, true];
  const next = () => {
    if (step === 3 && (!d.units.length || d.units.length !== generate(d).length)) set('units', generate(d));
    setStep(step + 1);
  };
  const save = async () => {
    setBusy(true); setErr({});
    try {
      const r = await post<{ id: number }>('projects.wizard', {}, {
        name: d.name, city: d.city || undefined, province: d.province || undefined, lat: d.lat, lng: d.lng, address: d.address || undefined, permitNo: d.permitNo || undefined, supervisor: d.supervisor || undefined,
        builderPartyId: portal ? undefined : Number(d.builderPartyId), landownerPartyId: !portal && d.landownerPartyId ? Number(d.landownerPartyId) : undefined, progressPct: Number(d.progressPct || 0),
        plannedDeliveryDay: d.plannedDeliveryDay || undefined, priceM2Rials: d.priceM2Rials ?? undefined, parkingPriceRials: d.parkingPriceRials ?? undefined, storagePriceRials: d.storagePriceRials ?? undefined,
        amenities: d.amenities,
        units: d.units.map((u) => ({ floor: u.floor, title: u.title, areaM2: u.areaM2 ? num(u.areaM2) : undefined, baseValueRials: u.baseValueRials, ownerPartyId: u.landowner && d.landownerPartyId ? Number(d.landownerPartyId) : undefined,
          parkingCount: u.parkingCount, storageCount: u.storageCount, parkingPriceRials: d.parkingPriceRials ?? 0, storagePriceRials: d.storagePriceRials ?? 0 })),
      });
      localStorage.removeItem(KEY);
      navigate(portal ? '/portal/own' : `/projects/${r.id}`);
    } catch (e) { setErr({ form: (e as Error).message }); } finally { setBusy(false); }
  };
  const total = d.units.reduce((s, u) => s + u.baseValueRials, 0);
  const amenityOptions = [...AMENITY_OPTIONS, ...d.amenities.filter((a) => !AMENITY_OPTIONS.includes(a))].map((a) => ({ value: a, label: a }));
  const addOther = () => { const t = other.trim(); if (t.length >= 2 && !d.amenities.includes(t)) set('amenities', [...d.amenities, t]); setOther(''); };
  return (
    <div className="space-y-3">
      <PageHeader title="پروژه تازه" />
      <Stepper label="قدم‌ها" steps={STEPS} current={step} onStep={setStep} />
      <Card>
        <div className="space-y-3">
          {step === 0 && <>
            <Field label="نام پروژه"><Input id="pw-name" value={d.name} onChange={(v) => set('name', v)} placeholder="برج نارون" /></Field>
            <PlacePicker id="pw-place" province={d.province} city={d.city} onChange={(p) => setD((x) => ({ ...x, ...p }))} />
            <div role="group" aria-labelledby="pw-map-label">
              <span id="pw-map-label" className="mb-1 block text-sm font-medium text-ink">جای پروژه روی نقشه (اختیاری)</span>
              <MapPicker lat={d.lat} lng={d.lng} province={d.province}
                onPick={(p) => setD((x) => ({ ...x, lat: p.lat, lng: p.lng, province: p.province ?? x.province, city: p.province ? (p.city ?? '') : x.city, address: x.address || p.address || '' }))}
                onClear={() => setD((x) => ({ ...x, lat: null, lng: null }))} />
            </div>
            <Field label="نشانی"><Input value={d.address} onChange={(v) => set('address', v)} /></Field>
          </>}
          {step === 1 && portal && <p className="flex items-center gap-2 rounded-ctl bg-sunken p-3 text-sm"><span className="font-bold">سازنده: {me.name}</span><span className="text-muted">· اگر مالک زمین جداست، به کارشناس‌تان بگویید.</span></p>}
          {step === 1 && !portal && <>
            <Field label="سازنده"><PartyPicker id="pw-builder" roles={['builder']} value={d.builderPartyId} onChange={(v) => set('builderPartyId', v)} /></Field>
            <Field label="مالک زمین (اگر جداست)"><PartyPicker roles={['landowner']} placeholder="ندارد" value={d.landownerPartyId} onChange={(v) => set('landownerPartyId', v)} /></Field>
          </>}
          {step === 2 && <>
            <Field label="شماره پروانه"><Input value={d.permitNo} onChange={(v) => set('permitNo', v)} dir="ltr" /></Field>
            <Field label="ناظر"><Input value={d.supervisor} onChange={(v) => set('supervisor', v)} /></Field>
            <Field label="پیشرفت (٪)"><Input value={d.progressPct} onChange={(v) => set('progressPct', v)} inputMode="numeric" dir="ltr" /></Field>
            <Field label="تحویل"><DateField optional yearsAhead={8} value={d.plannedDeliveryDay} onChange={(v) => set('plannedDeliveryDay', v)} /></Field>
          </>}
          {step === 3 && <>
            <div className="grid grid-cols-3 gap-2">
              <Field label="از طبقه"><Input id="pw-from" value={d.fromFloor} onChange={(v) => set('fromFloor', v)} inputMode="numeric" dir="ltr" /></Field>
              <Field label="تا طبقه"><Input id="pw-to" value={d.toFloor} onChange={(v) => set('toFloor', v)} inputMode="numeric" dir="ltr" /></Field>
              <Field label="واحد در طبقه"><Input id="pw-per" value={d.perFloor} onChange={(v) => set('perFloor', v)} inputMode="numeric" dir="ltr" /></Field>
            </div>
            <Field label="متراژ هر واحد (م²)"><Input value={d.areaM2} onChange={(v) => set('areaM2', v)} inputMode="decimal" dir="ltr" /></Field>
            <Field label="قیمت هر متر"><MoneyInput rials={d.priceM2Rials} onChange={(v) => set('priceM2Rials', v)} /></Field>
            <div className="grid grid-cols-[6rem_1fr] gap-2">
              <Field label="پارکینگ هر واحد"><Input id="pw-parking" value={d.parkingPer} onChange={(v) => set('parkingPer', v)} inputMode="numeric" dir="ltr" /></Field>
              <Field label="قیمت هر پارکینگ"><MoneyInput rials={d.parkingPriceRials} onChange={(v) => set('parkingPriceRials', v)} /></Field>
              <Field label="انباری هر واحد"><Input id="pw-storage" value={d.storagePer} onChange={(v) => set('storagePer', v)} inputMode="numeric" dir="ltr" /></Field>
              <Field label="قیمت هر انباری"><MoneyInput rials={d.storagePriceRials} onChange={(v) => set('storagePriceRials', v)} /></Field>
            </div>
            <p className="text-sm text-muted">{fa(generate(d).length)} واحد ساخته می‌شود؛ در قدم بعد هر کدام را می‌شود عوض کرد و طبقه اضافه کرد.</p>
          </>}
          {step === 4 && <FloorTable units={d.units} hasLandowner={!!d.landownerPartyId} prices={d} defaults={{ areaM2: d.areaM2, parkingCount: count(d.parkingPer), storageCount: count(d.storagePer) }} onChange={(u) => set('units', u)} />}
          {step === 5 && <>
            <p className="text-sm text-muted">پروژه کدام فضاهای مشترک را دارد؟</p>
            <Chips label={UNIT_EXTRA_LABEL.amenities} options={amenityOptions} value={d.amenities} onChange={(v) => set('amenities', v)} />
            <div className="flex items-end gap-2">
              <div className="flex-1"><Field label="مورد دیگر"><Input id="pw-amenity" value={other} onChange={setOther} placeholder="مثلاً زمین بازی کودک" /></Field></div>
              <Button variant="secondary" icon="add" onClick={addOther} disabled={other.trim().length < 2}>{UI_LABEL.add}</Button>
            </div>
          </>}
          {step === 6 && (
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="text-muted">پروژه</dt><dd>{d.name}{d.city ? ` · ${d.city}` : ''}{d.province ? ` · ${d.province}` : ''}</dd>
              <dt className="text-muted">واحدها</dt><dd>{fa(d.units.length)} واحد در {fa(new Set(d.units.map((u) => u.floor)).size)} طبقه</dd>
              <dt className="text-muted">{UNIT_EXTRA_LABEL.parking} و {UNIT_EXTRA_LABEL.storage}</dt><dd>{fa(d.units.reduce((s, u) => s + u.parkingCount, 0))} پارکینگ · {fa(d.units.reduce((s, u) => s + u.storageCount, 0))} انباری</dd>
              <dt className="text-muted">ارزش پایه</dt><dd>{formatToman(total)}</dd>
              <dt className="text-muted">{UNIT_EXTRA_LABEL.amenities}</dt><dd>{d.amenities.length ? d.amenities.join('، ') : 'ندارد'}</dd>
              {d.landownerPartyId && <><dt className="text-muted">سهم مالک زمین</dt><dd>{fa(d.units.filter((u) => u.landowner).length)} واحد</dd></>}
            </dl>
          )}
          <FormError message={err.form} />
          <WizardFooter inline step={step} total={STEPS.length} back={step > 0 ? { label: UI_LABEL.back, onClick: () => setStep(step - 1) } : { label: UI_LABEL.close, onClick: () => navigate(portal ? '/portal/own' : '/projects') }}>
            {step < STEPS.length - 1 ? <Button onClick={next} disabled={!ready[step]}>بعدی</Button> : <Button busy={busy} onClick={() => void save()}>ثبت پروژه</Button>}
          </WizardFooter>
          {step === 0 && (d.name || d.units.length > 0) && <button type="button" className="min-h-11 text-sm text-muted underline" onClick={() => { setD(blank); localStorage.removeItem(KEY); }}>شروع از اول</button>}
        </div>
      </Card>
    </div>
  );
}

type Prices = Pick<Draft, 'priceM2Rials' | 'parkingPriceRials' | 'storagePriceRials'>;

/** The units floor by floor (top floor first), drawn to scale; tap a unit to change it; add a unit to a floor, or a floor above or below. */
export function FloorTable(props: { units: Unit[]; hasLandowner: boolean; prices: Prices; defaults: { areaM2: string; parkingCount: number; storageCount: number }; onChange: (u: Unit[]) => void }) {
  const [open, setOpen] = useState<number | null>(null);
  const floors = [...new Set(props.units.map((u) => u.floor))].sort((a, b) => b - a);
  // a changed area or extra re-prices the unit, unless its value was typed by hand
  const upd = (i: number, patch: Partial<Unit>) => props.onChange(props.units.map((u, j) => {
    if (j !== i) return u;
    const x = { ...u, ...patch };
    return patch.baseValueRials !== undefined || x.byHand ? x : { ...x, baseValueRials: unitValue(props.prices, x) };
  }));
  const fresh = (floor: number): Unit => {
    const u = { floor, title: `واحد ${fa(props.units.length + 1)}`, areaM2: props.defaults.areaM2, landowner: false, parkingCount: props.defaults.parkingCount, storageCount: props.defaults.storageCount, baseValueRials: 0 };
    return { ...u, baseValueRials: unitValue(props.prices, u) };
  };
  const addOn = (floor: number) => { props.onChange([...props.units, fresh(floor)]); setOpen(props.units.length); };
  const addFloor = (where: 'above' | 'below') => {
    const f = floors.length ? (where === 'above' ? floors[0] + 1 : floors[floors.length - 1] - 1) : 1;
    if (f > 200 || f < -10) return;
    addOn(f);
  };
  const u = open != null ? props.units[open] : null;
  const plan = floors.map((f) => ({
    floor: f,
    units: props.units.flatMap((x, i) => (x.floor !== f ? [] : [{
      key: i, title: x.title, areaM2: x.areaM2 ? num(x.areaM2) : null, parkingCount: x.parkingCount, storageCount: x.storageCount,
      tone: open === i ? 'plain' as const : x.landowner ? 'owner' as const : 'plain' as const, selected: open === i, onClick: () => setOpen(open === i ? null : i),
    }])),
  }));
  return (
    <div className="space-y-2">
      <FloorPlan floors={plan} onAddUnit={addOn} onAddFloor={addFloor} />
      {props.hasLandowner && <p className="text-xs text-muted"><Badge tone="warn">زرد</Badge> = سهم مالک زمین</p>}
      {u && open != null && (
        <div className="space-y-2 rounded-ctl bg-sunken p-3">
          <Field label="عنوان"><Input value={u.title} onChange={(v) => upd(open, { title: v })} /></Field>
          <Field label="متراژ (م²)"><Input id="pw-unit-area" value={u.areaM2} onChange={(v) => upd(open, { areaM2: v })} inputMode="decimal" dir="ltr" /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="پارکینگ"><Input id="pw-unit-parking" value={String(u.parkingCount)} onChange={(v) => upd(open, { parkingCount: count(v) })} inputMode="numeric" dir="ltr" /></Field>
            <Field label="انباری"><Input id="pw-unit-storage" value={String(u.storageCount)} onChange={(v) => upd(open, { storageCount: count(v) })} inputMode="numeric" dir="ltr" /></Field>
          </div>
          <Field label="ارزش پایه" hint={u.byHand ? 'دستی وارد شده' : 'متراژ × قیمت متر + پارکینگ + انباری'}>
            <MoneyInput key={`${open}-${u.baseValueRials}`} rials={u.baseValueRials || null} onChange={(v) => upd(open, { baseValueRials: v ?? 0, byHand: v != null })} />
          </Field>
          {props.hasLandowner && <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={u.landowner} onChange={() => upd(open, { landowner: !u.landowner })} />سهم مالک زمین</label>}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setOpen(null)}>بستن</Button>
            <Button variant="ghost" onClick={() => { props.onChange(props.units.filter((_, j) => j !== open)); setOpen(null); }}>حذف واحد</Button>
          </div>
        </div>
      )}
    </div>
  );
}
