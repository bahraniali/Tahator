/**
 * «پروژه تازه» as a step-by-step guide on the phone: name and place, builder and landowner, permit and dates, floors, the floor table
 * of units, then a review; one question per screen, «بازگشت» keeps everything, and an unfinished guide is kept on this device.
 *
 * Rules: the floor table is generated from floors × units per floor with a default area and price per m², then each unit can be changed
 *        by tap; a unit belongs to the builder or (tap) to the landowner; everything is saved in one go by the server, which checks it.
 * Never: saves a half-made project; keeps a draft anywhere but this device's storage.
 */
import { useEffect, useState } from 'react';
import { post } from '../lib/api.ts';
import { navigate } from '../lib/router.tsx';
import { Badge, Button, Card, cx, DateField, Field, FormError, Input, MoneyInput, PageHeader } from '../Components/ui.tsx';
import { PartyPicker } from '../Components/QuickCreate.tsx';
import { formatToman } from '../../../shared/money.ts';
import { UI_LABEL } from '../../../shared/glossary.ts';

interface Unit { floor: number; title: string; areaM2: string; baseValueRials: number; landowner: boolean }
interface Draft {
  name: string; city: string; address: string; builderPartyId: string; landownerPartyId: string; permitNo: string; supervisor: string; progressPct: string; plannedDeliveryDay: string;
  fromFloor: string; toFloor: string; perFloor: string; areaM2: string; priceM2Rials: number | null; units: Unit[];
}

const KEY = 'tahator.projectWizard';
const STEPS = ['نام و جا', 'سازنده', 'پروانه', 'طبقه‌ها', 'واحدها', 'مرور'];
const blank: Draft = { name: '', city: '', address: '', builderPartyId: '', landownerPartyId: '', permitNo: '', supervisor: '', progressPct: '0', plannedDeliveryDay: '', fromFloor: '1', toFloor: '5', perFloor: '2', areaM2: '100', priceM2Rials: null, units: [] };
const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 2 });
const num = (s: string) => Number(s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace('٫', '.'));

function generate(d: Draft): Unit[] {
  const from = Math.trunc(num(d.fromFloor)); const to = Math.trunc(num(d.toFloor)); const per = Math.trunc(num(d.perFloor)); const area = num(d.areaM2);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || per < 1 || per > 20 || to - from > 100) return [];
  const out: Unit[] = [];
  let n = 0;
  for (let f = from; f <= to; f += 1) for (let i = 0; i < per; i += 1) {
    n += 1;
    out.push({ floor: f, title: `واحد ${fa(n)}`, areaM2: Number.isFinite(area) && area > 0 ? String(area) : '', baseValueRials: d.priceM2Rials && area > 0 ? Math.round(d.priceM2Rials * area) : 0, landowner: false });
  }
  return out;
}

export function ProjectWizard() {
  const [d, setD] = useState<Draft>(() => { try { return { ...blank, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } as Draft; } catch { return blank; } });
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ form?: string; field?: string }>({});
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(d)); }, [d]);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const ready = [d.name.trim().length >= 2, !!d.builderPartyId, true, generate(d).length > 0 || d.units.length > 0, d.units.length > 0, true];
  const next = () => {
    if (step === 3 && (!d.units.length || d.units.length !== generate(d).length)) set('units', generate(d));
    setStep(step + 1);
  };
  const save = async () => {
    setBusy(true); setErr({});
    try {
      const r = await post<{ id: number }>('projects.wizard', {}, {
        name: d.name, city: d.city || undefined, address: d.address || undefined, permitNo: d.permitNo || undefined, supervisor: d.supervisor || undefined,
        builderPartyId: Number(d.builderPartyId), landownerPartyId: d.landownerPartyId ? Number(d.landownerPartyId) : undefined, progressPct: Number(d.progressPct || 0),
        plannedDeliveryDay: d.plannedDeliveryDay || undefined,
        units: d.units.map((u) => ({ floor: u.floor, title: u.title, areaM2: u.areaM2 ? num(u.areaM2) : undefined, baseValueRials: u.baseValueRials, ownerPartyId: u.landowner && d.landownerPartyId ? Number(d.landownerPartyId) : undefined })),
      });
      localStorage.removeItem(KEY);
      navigate(`/projects/${r.id}`);
    } catch (e) { setErr({ form: (e as Error).message }); } finally { setBusy(false); }
  };
  const total = d.units.reduce((s, u) => s + u.baseValueRials, 0);
  return (
    <div className="space-y-3">
      <PageHeader title="پروژه تازه" />
      <ol className="flex gap-1" aria-label="قدم‌ها">
        {STEPS.map((w, i) => <li key={w} aria-current={i === step ? 'step' : undefined} className={cx('flex-1 rounded-full py-1 text-center text-[11px] font-bold', i === step ? 'bg-brand text-on-brand' : i < step ? 'bg-brand-soft text-brand' : 'bg-sunken text-muted')}>{w}</li>)}
      </ol>
      <Card>
        <div className="space-y-3">
          {step === 0 && <>
            <Field label="نام پروژه"><Input id="pw-name" value={d.name} onChange={(v) => set('name', v)} placeholder="برج نارون" /></Field>
            <Field label="شهر"><Input value={d.city} onChange={(v) => set('city', v)} /></Field>
            <Field label="نشانی"><Input value={d.address} onChange={(v) => set('address', v)} /></Field>
          </>}
          {step === 1 && <>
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
            <p className="text-sm text-muted">{fa(generate(d).length)} واحد ساخته می‌شود؛ در قدم بعد هر کدام را می‌شود عوض کرد.</p>
          </>}
          {step === 4 && <FloorTable units={d.units} hasLandowner={!!d.landownerPartyId} priceM2={d.priceM2Rials} onChange={(u) => set('units', u)} />}
          {step === 5 && (
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="text-muted">پروژه</dt><dd>{d.name}{d.city ? ` · ${d.city}` : ''}</dd>
              <dt className="text-muted">واحدها</dt><dd>{fa(d.units.length)} واحد در {fa(new Set(d.units.map((u) => u.floor)).size)} طبقه</dd>
              <dt className="text-muted">ارزش پایه</dt><dd>{formatToman(total)}</dd>
              {d.landownerPartyId && <><dt className="text-muted">سهم مالک زمین</dt><dd>{fa(d.units.filter((u) => u.landowner).length)} واحد</dd></>}
            </dl>
          )}
          <FormError message={err.form} />
          <div className="flex gap-2">
            {step < 5 ? <Button onClick={next} disabled={!ready[step]}>بعدی</Button> : <Button busy={busy} onClick={() => void save()}>ثبت پروژه</Button>}
            {step > 0 ? <Button variant="secondary" onClick={() => setStep(step - 1)}>{UI_LABEL.back}</Button> : <Button variant="secondary" onClick={() => navigate('/projects')}>{UI_LABEL.close}</Button>}
          </div>
          {step === 0 && (d.name || d.units.length > 0) && <button type="button" className="min-h-11 text-sm text-muted underline" onClick={() => { setD(blank); localStorage.removeItem(KEY); }}>شروع از اول</button>}
        </div>
      </Card>
    </div>
  );
}

/** The units floor by floor (top floor first); tap a unit to change its title, area, value or owner. */
export function FloorTable(props: { units: Unit[]; hasLandowner: boolean; priceM2: number | null; onChange: (u: Unit[]) => void }) {
  const [open, setOpen] = useState<number | null>(null);
  const floors = [...new Set(props.units.map((u) => u.floor))].sort((a, b) => b - a);
  const upd = (i: number, patch: Partial<Unit>) => props.onChange(props.units.map((u, j) => (j === i ? { ...u, ...patch } : u)));
  const addOn = (floor: number) => props.onChange([...props.units, { floor, title: `واحد ${fa(props.units.length + 1)}`, areaM2: '', baseValueRials: 0, landowner: false }]);
  const u = open != null ? props.units[open] : null;
  return (
    <div className="space-y-2">
      {floors.map((f) => (
        <div key={f} className="flex items-start gap-2">
          <span className="w-14 shrink-0 pt-3 text-xs text-muted">طبقهٔ {fa(f)}</span>
          <div className="flex flex-wrap gap-1">
            {props.units.map((x, i) => x.floor !== f ? null : (
              <button key={i} type="button" onClick={() => setOpen(i)} className={cx('press min-h-11 rounded-ctl border px-2 text-xs', open === i ? 'border-brand bg-brand-soft' : x.landowner ? 'border-warn bg-warn-soft' : 'border-line bg-surface')}>
                <b className="block">{x.title}</b>{x.areaM2 ? `${fa(num(x.areaM2))} م²` : 'بی‌متراژ'}
              </button>
            ))}
            <button type="button" aria-label={`واحد تازه در طبقهٔ ${fa(f)}`} onClick={() => addOn(f)} className="press min-h-11 rounded-ctl border border-dashed border-brand px-3 text-brand">+</button>
          </div>
        </div>
      ))}
      {props.hasLandowner && <p className="text-xs text-muted"><Badge tone="warn">زرد</Badge> = سهم مالک زمین</p>}
      {u && open != null && (
        <div className="space-y-2 rounded-ctl bg-sunken p-3">
          <Field label="عنوان"><Input value={u.title} onChange={(v) => upd(open, { title: v })} /></Field>
          <Field label="متراژ (م²)"><Input value={u.areaM2} onChange={(v) => upd(open, { areaM2: v, baseValueRials: props.priceM2 && num(v) > 0 ? Math.round(props.priceM2 * num(v)) : u.baseValueRials })} inputMode="decimal" dir="ltr" /></Field>
          <Field label="ارزش پایه"><MoneyInput key={`${open}-${u.baseValueRials}`} rials={u.baseValueRials || null} onChange={(v) => upd(open, { baseValueRials: v ?? 0 })} /></Field>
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
