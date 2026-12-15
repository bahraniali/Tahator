/**
 * Make a party or a project without leaving the form you are in: the «طرف تازه» and «پروژه تازه» dialogs, and the
 * PartyPicker / ProjectPicker that every form uses, each with a «+ طرف تازه» card that also shows when the list is empty.
 *
 * Rules: the picker loads its own list, offers «+ …» only to someone with the write permission (the server checks again),
 * and selects the new record when its dialog saves; a new party starts with the role the form was asking for.
 * Never: decides who may create (the server refuses without parties.write / projects.write); keeps its own copy of a list after a save.
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Button, DateField, Dialog, Field, FormError, Input, Select, Textarea, useForm, useLoad } from './ui.tsx';
import { can, useMe } from '../main.tsx';
import { CategoryPicker } from './CategoryPicker.tsx';
import { NAV_LABEL, PARTY_ROLE_LABEL, PLACE_DEFAULT, UI_LABEL } from '../../../shared/glossary.ts';
import { PlacePicker, RegionPicker } from './PlacePicker.tsx';
import { checkBankAccount } from '../../../shared/persian.ts';

/** What the typed account is while typing: the bank of a right IBAN or card, or what is wrong with it (the server checks again). */
function bankHint(v: string): string | undefined {
  if (v.replace(/\s/g, '').length < 5) return undefined;
  const c = checkBankAccount(v);
  if (!c.ok) return c.kind === 'iban' ? 'رقم‌های شبا با هم جور نیست' : c.kind === 'card' ? 'شمارهٔ کارت درست نیست' : undefined;
  return c.kind === 'iban' ? `شبا درست است${c.bank ? ` · ${c.bank}` : ''}` : c.kind === 'card' ? `کارت درست است${c.bank ? ` · ${c.bank}` : ''}` : 'شمارهٔ حساب';
}

export interface PartyOpt { id: number; name: string; roles: string[]; isPlatform: boolean }
interface ProjectOpt { id: number; name: string }

export function NewParty(props: { open: boolean; onClose: () => void; onDone: (id: number) => void; roles?: string[] }) {
  const blank = { kind: 'company', name: '', nationalId: '', phone: '', bankAccount: '', province: PLACE_DEFAULT.province as string, city: PLACE_DEFAULT.city as string, address: '', activity: '', referrerPartyId: '', notes: '', roles: props.roles ?? ([] as string[]), scopeId: '', regions: [] as string[] };
  const f = useForm(blank);
  const supplier = f.values.roles.includes('supplier') || f.values.roles.includes('service_provider');
  const toggle = (r: string) => f.set('roles', f.values.roles.includes(r) ? f.values.roles.filter((x) => x !== r) : [...f.values.roles, r]);
  return (
    <Dialog open={props.open} onClose={props.onClose} title="طرف تازه">
      <form className="space-y-3" onSubmit={f.submit(async ({ referrerPartyId, scopeId, regions, ...v }, key) => {
        const r = await post<{ id: number }>('parties.create', {}, { ...v, referrerPartyId: referrerPartyId ? Number(referrerPartyId) : undefined }, key);
        if (supplier && (scopeId || regions.length)) await post('parties.scope', { id: r.id }, { categoryIds: scopeId ? [Number(scopeId)] : [], regions });
        f.setValues(blank); props.onDone(r.id);
      })}>
        <Field label="نوع"><Select value={f.values.kind} onChange={(v) => f.set('kind', v)} options={[{ value: 'company', label: 'شرکت (حقوقی)' }, { value: 'person', label: 'شخص (حقیقی)' }]} /></Field>
        <Field label="نام" error={f.errors.name}><Input id="np-name" value={f.values.name} onChange={(v) => f.set('name', v)} /></Field>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{NAV_LABEL.roles}</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries(PARTY_ROLE_LABEL).map(([r, label]) => (
              <label key={r} className="flex min-h-11 items-center gap-2 rounded-ctl border border-line px-3 text-sm">
                <input type="checkbox" checked={f.values.roles.includes(r)} onChange={() => toggle(r)} />{label}
              </label>
            ))}
          </div>
          {f.errors.roles && <p className="mt-1 text-sm text-bad">{f.errors.roles}</p>}
        </fieldset>
        <Field label={f.values.kind === 'person' ? 'کد ملی' : 'شناسه ملی'} error={f.errors.nationalId}><Input value={f.values.nationalId} onChange={(v) => f.set('nationalId', v)} inputMode="numeric" dir="ltr" /></Field>
        <Field label="تلفن" error={f.errors.phone}><Input value={f.values.phone} onChange={(v) => f.set('phone', v)} inputMode="tel" dir="ltr" /></Field>
        <Field label="شماره شبا" error={f.errors.bankAccount} hint={bankHint(f.values.bankAccount)}><Input value={f.values.bankAccount} onChange={(v) => f.set('bankAccount', v)} dir="ltr" /></Field>
        <PlacePicker id="np-place" province={f.values.province} city={f.values.city} errors={{ province: f.errors.province }} onChange={(p) => f.setValues({ ...f.values, ...p })} />
        <Field label="نشانی"><Input value={f.values.address} onChange={(v) => f.set('address', v)} /></Field>
        {supplier ? <>
          <Field label="حوزهٔ کار (از فهرست کالا و خدمات)" hint="بقیهٔ حوزه‌ها را بعداً در صفحهٔ همین طرف اضافه کنید." error={f.errors.categoryIds}><CategoryPicker id="np-scope" value={f.values.scopeId} onChange={(id) => f.set('scopeId', id)} /></Field>
          <Field label="شهرها یا استان‌هایی که کار می‌کند" hint="خالی یعنی همه‌جا." error={f.errors.regions}><RegionPicker id="np-regions" value={f.values.regions} onChange={(v) => f.set('regions', v)} /></Field>
        </> : <Field label="زمینهٔ کار"><Input id="np-activity" value={f.values.activity} onChange={(v) => f.set('activity', v)} /></Field>}
        {!f.values.roles.includes('referrer') && <Field label={PARTY_ROLE_LABEL.referrer} error={f.errors.referrerPartyId}><ReferrerSelect active={props.open} value={f.values.referrerPartyId} onChange={(v) => f.set('referrerPartyId', v)} /></Field>}
        <Field label="یادداشت"><Textarea value={f.values.notes} onChange={(v) => f.set('notes', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

/** A referrer choice without «+ تازه» (a NewParty inside NewParty would nest dialogs). */
function ReferrerSelect(props: { value: string; onChange: (v: string) => void; active: boolean }) {
  const list = useLoad(() => (props.active ? get<{ id: number; name: string }[]>('parties.list', { role: 'referrer' }) : Promise.resolve([])), [props.active]);
  return <Select id="np-referrer" value={props.value} onChange={props.onChange} placeholder="بدون معرف" options={(list.data ?? []).map((p) => ({ value: String(p.id), label: p.name }))} />;
}

export function NewProject(props: { open: boolean; onClose: () => void; onDone: (id: number) => void; builderPartyId?: string }) {
  const blank = { name: '', province: PLACE_DEFAULT.province as string, city: PLACE_DEFAULT.city as string, address: '', permitNo: '', builderPartyId: props.builderPartyId ?? '', progressPct: '0', supervisor: '', plannedDeliveryDay: '' };
  const f = useForm(blank);
  return (
    <Dialog open={props.open} onClose={props.onClose} title="پروژه تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        const r = await post<{ id: number }>('projects.create', {}, { ...v, builderPartyId: Number(v.builderPartyId), progressPct: Number(v.progressPct || 0), plannedDeliveryDay: v.plannedDeliveryDay || undefined }, key);
        f.setValues(blank); props.onDone(r.id);
      })}>
        <Field label="نام" error={f.errors.name}><Input id="nj-name" value={f.values.name} onChange={(v) => f.set('name', v)} /></Field>
        <Field label="سازنده" error={f.errors.builderPartyId}><PartyPicker id="nj-builder" active={props.open} roles={['builder']} value={f.values.builderPartyId} onChange={(v) => f.set('builderPartyId', v)} /></Field>
        <PlacePicker id="nj-place" province={f.values.province} city={f.values.city} errors={{ province: f.errors.province }} onChange={(p) => f.setValues({ ...f.values, ...p })} />
        <Field label="نشانی"><Input value={f.values.address} onChange={(v) => f.set('address', v)} /></Field>
        <Field label="شماره پروانه" error={f.errors.permitNo}><Input value={f.values.permitNo} onChange={(v) => f.set('permitNo', v)} dir="ltr" /></Field>
        <Field label="ناظر"><Input value={f.values.supervisor} onChange={(v) => f.set('supervisor', v)} /></Field>
        <Field label="پیشرفت (٪)" error={f.errors.progressPct}><Input value={f.values.progressPct} onChange={(v) => f.set('progressPct', v)} inputMode="numeric" dir="ltr" /></Field>
        <Field label="تحویل" error={f.errors.plannedDeliveryDay}><DateField optional yearsAhead={8} value={f.values.plannedDeliveryDay} onChange={(v) => f.set('plannedDeliveryDay', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

/**
 * A party choice with «+ طرف تازه». `roles` keeps parties that hold any of them (and gives a new party the first one);
 * `exclude` drops ids; the platform itself is left out unless `withPlatform`. `active` false skips loading (a closed dialog).
 */
export function PartyPicker(props: { value: string; onChange: (v: string) => void; roles?: string[]; exclude?: number[]; withPlatform?: boolean; active?: boolean; id?: string; placeholder?: string; searchable?: boolean; onCreated?: (id: number) => void }) {
  const me = useMe();
  const active = props.active ?? true;
  const list = useLoad(() => (active ? get<PartyOpt[]>('parties.list') : Promise.resolve([] as PartyOpt[])), [active]);
  const [making, setMaking] = useState(false);
  const opts = (list.data ?? [])
    .filter((p) => (props.withPlatform || !p.isPlatform) && !(props.exclude ?? []).includes(p.id) && (!props.roles?.length || props.roles.some((r) => p.roles.includes(r))))
    .map((p) => ({ value: String(p.id), label: p.name }));
  return (
    <>
      <Select id={props.id} value={props.value} onChange={props.onChange} placeholder={props.placeholder ?? UI_LABEL.choose} options={opts} searchable={props.searchable}
        create={can(me, 'parties.write') ? { label: 'طرف تازه', onClick: () => setMaking(true) } : undefined} />
      {can(me, 'parties.write') && (
        <NewParty open={making} roles={props.roles?.slice(0, 1)} onClose={() => setMaking(false)}
          onDone={(id) => { setMaking(false); list.reload(); props.onChange(String(id)); props.onCreated?.(id); }} />
      )}
    </>
  );
}

/** A project choice with «+ پروژه تازه»; `placeholder` other than «انتخاب کنید» is a real empty choice («بدون پروژه»). */
export function ProjectPicker(props: { value: string; onChange: (v: string) => void; active?: boolean; id?: string; placeholder?: string; onCreated?: () => void; only?: number[] }) {
  const me = useMe();
  const active = props.active ?? true;
  const list = useLoad(() => (active ? get<ProjectOpt[]>('projects.list') : Promise.resolve([] as ProjectOpt[])), [active]);
  const [making, setMaking] = useState(false);
  return (
    <>
      <Select id={props.id} value={props.value} onChange={props.onChange} placeholder={props.placeholder ?? UI_LABEL.choose}
        options={(list.data ?? []).filter((p) => !props.only || props.only.includes(p.id)).map((p) => ({ value: String(p.id), label: p.name }))}
        create={can(me, 'projects.write') ? { label: 'پروژه تازه', onClick: () => setMaking(true) } : undefined} />
      {can(me, 'projects.write') && (
        <NewProject open={making} onClose={() => setMaking(false)}
          onDone={(id) => { setMaking(false); list.reload(); props.onChange(String(id)); props.onCreated?.(); }} />
      )}
    </>
  );
}
ProjectPicker.isPicker = true;
PartyPicker.isPicker = true;
