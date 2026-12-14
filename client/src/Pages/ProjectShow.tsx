/**
 * One project: its facts (usage, stage, areas, unit value, what is open to trade; editable), the units floor by floor (colour = how much is already in deals), the project's photos and plans, and one
 * unit's files (with the project's plans for its floor) by tapping it; more units can be added to a floor.
 *
 * Rules: the share in deals comes from the server; adding units goes through the same check as the wizard.
 * Never: shows a unit as free when the server says part of it is committed.
 */
import { useState } from 'react';
import { usePageData } from '../lib/page.ts';
import { post } from '../lib/api.ts';
import { Link } from '../lib/router.tsx';
import { Badge, Button, Card, Chips, DateField, Dialog, ErrorBox, Field, FormError, Input, MetaRow, Money, MoneyInput, PageHeader, Select, Skeleton, useForm, useToast } from '../Components/ui.tsx';
import { Files } from '../Components/Files.tsx';
import { AttachedFiles, AttachPicker, uploadAll } from '../Components/Attach.tsx';
import { Icon } from '../lib/icons.tsx';
import { can, useMe } from '../main.tsx';
import { AMENITY_OPTIONS, CONSTRUCTION_STAGE_LABEL, NAV_LABEL, UI_LABEL, UNIT_EXTRA_LABEL, USAGE_KIND_LABEL } from '../../../shared/glossary.ts';
import { FloorPlan } from '../Components/FloorPlan.tsx';
import { showDay } from '../../../shared/time.ts';

interface Valuation { id: number; valueRials: number; validUntil: string; day: string; appraiser: string; valid: boolean }
interface Unit {
  valuation: Valuation | null; id: number; title: string; areaM2x100: number | null; floor: number | null; baseValueRials: number; committedBp: number; ownerName: string; ownerPartyId: number; tradable: boolean;
  parkingCount: number; storageCount: number; parkingPriceRials: number; storagePriceRials: number;
}
interface Detail {
  id: number; name: string; city: string | null; address: string | null; permitNo: string | null; progressPct: number; supervisor: string | null; plannedDeliveryDay: string | null;
  builderName: string; builderPartyId: number; landownerName: string | null; floors: { floor: number; units: Unit[] }[]; unitCount: number; totalValueRials: number; committedCount: number;
  valuation: Valuation | null;
  amenities: string[]; priceM2Rials: number | null; parkingPriceRials: number | null; storagePriceRials: number | null;
  usageKind: string | null; constructionStage: string | null; totalAreaM2x100: number | null; declaredUnitCount: number | null; unitAreaM2x100: number | null; unitValueRials: number | null; tradableNote: string | null;
}

const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 2 });

export function ProjectShow(props: { id: number }) {
  const me = useMe();
  const q = usePageData<Detail>();
  const [unit, setUnit] = useState<Unit | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const toast = useToast();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const p = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title={p.name} actions={<Link to="/projects" className="flex min-h-11 items-center gap-1 text-sm text-brand"><Icon of="projects" size="badge" />{NAV_LABEL.projects}</Link>} />
      <MetaRow className="-mt-2" items={[
        { icon: 'person', label: 'سازنده', text: p.builderName }, !!p.landownerName && { icon: 'person', label: 'مالک زمین', text: p.landownerName },
        !!p.city && { icon: 'place', text: p.city }, { icon: 'share', label: 'پیشرفت', text: `${fa(p.progressPct)}٪` },
        !!p.plannedDeliveryDay && { icon: 'due', label: 'تحویل', text: showDay(p.plannedDeliveryDay) }, !!p.permitNo && { icon: 'regNo', label: 'پروانه', text: <bdi className="num">{p.permitNo}</bdi> },
      ]} />
      <Card title="مشخصات پروژه" actions={can(me, 'projects.write') ? <Button variant="secondary" onClick={() => setEditing(true)}>{UI_LABEL.edit}</Button> : undefined}>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div><dt className="text-muted">کاربری</dt><dd>{p.usageKind ? USAGE_KIND_LABEL[p.usageKind] : '—'}</dd></div>
          <div><dt className="text-muted">مرحلهٔ ساخت</dt><dd>{p.constructionStage ? CONSTRUCTION_STAGE_LABEL[p.constructionStage] : '—'}</dd></div>
          <div><dt className="text-muted">متراژ کل</dt><dd className="num">{p.totalAreaM2x100 ? `${fa(p.totalAreaM2x100 / 100)} م²` : '—'}</dd></div>
          <div><dt className="text-muted">تعداد واحد</dt><dd className="num">{p.declaredUnitCount ? fa(p.declaredUnitCount) : '—'}</dd></div>
          <div><dt className="text-muted">متراژ هر واحد</dt><dd className="num">{p.unitAreaM2x100 ? `${fa(p.unitAreaM2x100 / 100)} م²` : '—'}</dd></div>
          <div><dt className="text-muted">ارزش هر واحد</dt><dd>{p.unitValueRials != null ? <Money rials={p.unitValueRials} /> : '—'}</dd></div>
          <div className="col-span-2"><dt className="text-muted">قابل تهاتر</dt><dd>{p.tradableNote ?? '—'}</dd></div>
        </dl>
        <ValuationLine v={p.valuation} subjectType="project" subjectId={p.id} onDone={q.reload} />
      </Card>
      <Card title={`واحدها (${fa(p.unitCount)})`} actions={can(me, 'projects.write') ? <Button variant="secondary" onClick={() => setAdding(!adding)}>افزودن واحد</Button> : undefined}>
        <p className="mb-3 text-sm text-muted">ارزش پایه {<Money rials={p.totalValueRials} />} · {fa(p.committedCount)} واحد در معامله</p>
        {adding && <AddUnits projectId={p.id} onDone={() => { setAdding(false); q.reload(); }} />}
        {p.floors.length === 0 ? <p className="text-sm text-muted">هنوز واحدی ثبت نشده.</p> : (
          <div className="space-y-2">
            <FloorPlan floors={p.floors.map((f) => ({
              floor: f.floor,
              units: f.units.map((u) => ({
                key: u.id, title: u.title, areaM2: u.areaM2x100 ? u.areaM2x100 / 100 : null, parkingCount: u.parkingCount, storageCount: u.storageCount, selected: unit?.id === u.id,
                tone: u.committedBp >= 10000 ? 'bad' as const : u.committedBp > 0 ? 'warn' as const : 'ok' as const, extra: u.committedBp > 0 ? `${fa(u.committedBp / 100)}٪` : undefined,
                badge: !u.tradable ? <Icon of="locked" size="badge" className="ms-1 inline" /> : undefined, onClick: () => setUnit(unit?.id === u.id ? null : u),
              })),
            }))} />
            <p className="flex flex-wrap gap-1 text-xs"><Badge tone="ok">آزاد</Badge><Badge tone="warn">بخشی در معامله</Badge><Badge tone="bad">کامل</Badge><Badge tone="neutral"><Icon of="locked" size="badge" />برای تهاتر نمی‌دهد</Badge></p>
          </div>
        )}
      </Card>
      <Amenities projectId={p.id} items={p.amenities} canEdit={can(me, 'projects.write')} onDone={q.reload} />
      {unit && (
        <Card title={unit.title}>
          <MetaRow items={[{ icon: 'person', label: 'مالک', text: unit.ownerName }, { icon: 'share', label: 'در معامله', text: `${fa(unit.committedBp / 100)}٪` }]} />
          <p className="mt-1 text-sm">ارزش پایه <Money rials={unit.baseValueRials} /></p>
          {(unit.parkingCount > 0 || unit.storageCount > 0) && (
            <MetaRow className="mt-1" items={[
              unit.parkingCount > 0 && { icon: 'parking', label: UNIT_EXTRA_LABEL.parking, text: <>{fa(unit.parkingCount)} {UNIT_EXTRA_LABEL.parking}{unit.parkingPriceRials > 0 && <> · هر کدام <Money rials={unit.parkingPriceRials} /></>}</> },
              unit.storageCount > 0 && { icon: 'storage', label: UNIT_EXTRA_LABEL.storage, text: <>{fa(unit.storageCount)} {UNIT_EXTRA_LABEL.storage}{unit.storagePriceRials > 0 && <> · هر کدام <Money rials={unit.storagePriceRials} /></>}</> },
            ]} />
          )}
          <ValuationLine v={unit.valuation} subjectType="asset" subjectId={unit.id} onDone={() => { setUnit(null); q.reload(); }} />
          {can(me, 'projects.write') && (
            <label className="mt-2 flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={unit.tradable} onChange={async (e) => {
                const to = e.target.checked;
                await post('assets.tradable', { id: unit.id }, { tradable: to });
                setUnit({ ...unit, tradable: to }); q.reload();
                toast({ tone: 'ok', text: to ? 'برای تهاتر باز شد' : 'از تهاتر بیرون رفت', undo: async () => { await post('assets.tradable', { id: unit.id }, { tradable: !to }); setUnit({ ...unit, tradable: !to }); q.reload(); } });
              }} />سازنده این واحد را برای تهاتر می‌دهد
            </label>
          )}
          <div className="mt-3"><Files ownerType="asset" ownerId={unit.id} title="عکس و نقشهٔ واحد" /></div>
        </Card>
      )}
      <Files ownerType="project" ownerId={p.id} title="عکس و نقشهٔ پروژه" />
      <FactsDialog open={editing} project={p} onClose={() => setEditing(false)} onDone={() => { setEditing(false); q.reload(); }} />
    </div>
  );
}

/** The newest appraiser's valuation and its last valid day; an appraiser records a new one in place. */
function ValuationLine(props: { v: Valuation | null; subjectType: 'project' | 'asset'; subjectId: number; onDone: () => void }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const f = useForm({ valueRials: null as number | null, validUntil: '', note: '' });
  const [files, setFiles] = useState<File[]>([]);
  return (
    <div className="mt-3 border-t border-line pt-2 text-sm">
      {props.v ? (
        <p className="flex flex-wrap items-center gap-2"><span className="text-muted">کارشناسی</span><Money rials={props.v.valueRials} />
          <Badge tone={props.v.valid ? 'ok' : 'bad'}>{props.v.valid ? `معتبر تا ${showDay(props.v.validUntil)}` : `منقضی از ${showDay(props.v.validUntil)}`}</Badge></p>
      ) : null}
      {props.v && <AttachedFiles ownerType="valuation" ownerId={props.v.id} />}
      {props.v ? null : (
        <p className="text-warn">کارشناسی معتبر ندارد؛ بدون آن در معامله نمی‌آید.</p>
      )}
      {can(me, 'valuation.write') && !open && <Button variant="ghost" onClick={() => setOpen(true)}>کارشناسی تازه</Button>}
      {open && (
        <form className="mt-2 space-y-2 rounded-ctl bg-sunken p-3" onSubmit={f.submit(async (v, key) => {
          const r = await post<{ id: number }>('valuations.property', {}, { subjectType: props.subjectType, subjectId: props.subjectId, valueRials: v.valueRials ?? 0, validUntil: v.validUntil, note: v.note }, key);
          await uploadAll('valuation', r.id, files, 'appraisal');
          setFiles([]); setOpen(false); props.onDone();
        })}>
          <Field label="ارزش" error={f.errors.valueRials}><MoneyInput rials={f.values.valueRials} onChange={(v) => f.set('valueRials', v)} /></Field>
          <Field label="معتبر تا" error={f.errors.validUntil}><DateField yearsAhead={2} value={f.values.validUntil} onChange={(v) => f.set('validUntil', v)} /></Field>
          <Field label="یادداشت"><Input value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
          <AttachPicker files={files} onChange={setFiles} label="پیوست گزارش کارشناسی" />
          <FormError message={f.errors.form} />
          <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={() => setOpen(false)}>{UI_LABEL.close}</Button></div>
        </form>
      )}
    </div>
  );
}

function FactsDialog(props: { open: boolean; project: Detail; onClose: () => void; onDone: () => void }) {
  const p = props.project;
  const m2 = (v: number | null) => (v ? String(v / 100) : '');
  const f = useForm({ usageKind: p.usageKind ?? '', constructionStage: p.constructionStage ?? '', totalAreaM2: m2(p.totalAreaM2x100), unitCount: p.declaredUnitCount ? String(p.declaredUnitCount) : '',
    unitAreaM2: m2(p.unitAreaM2x100), unitValueRials: p.unitValueRials, tradableNote: p.tradableNote ?? '' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="مشخصات پروژه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('projects.facts', { id: p.id }, { ...v, unitCount: v.unitCount ? Number(v.unitCount) : undefined, unitValueRials: v.unitValueRials ?? undefined }, key);
        props.onDone();
      })}>
        <Field label="کاربری" error={f.errors.usageKind}><Select id="pf-usage" value={f.values.usageKind} onChange={(v) => f.set('usageKind', v)} placeholder="نامشخص" options={Object.entries(USAGE_KIND_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="مرحلهٔ ساخت" error={f.errors.constructionStage}><Select value={f.values.constructionStage} onChange={(v) => f.set('constructionStage', v)} placeholder="نامشخص" options={Object.entries(CONSTRUCTION_STAGE_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="متراژ کل (م²)" error={f.errors.totalAreaM2}><Input value={f.values.totalAreaM2} onChange={(v) => f.set('totalAreaM2', v)} inputMode="decimal" dir="ltr" /></Field>
          <Field label="تعداد واحد" error={f.errors.unitCount}><Input value={f.values.unitCount} onChange={(v) => f.set('unitCount', v)} inputMode="numeric" dir="ltr" /></Field>
        </div>
        <Field label="متراژ هر واحد (م²)" error={f.errors.unitAreaM2}><Input value={f.values.unitAreaM2} onChange={(v) => f.set('unitAreaM2', v)} inputMode="decimal" dir="ltr" /></Field>
        <Field label="ارزش هر واحد" error={f.errors.unitValueRials}><MoneyInput rials={f.values.unitValueRials} onChange={(v) => f.set('unitValueRials', v)} /></Field>
        <Field label="چه چیزی را برای تهاتر می‌دهد" hint="مثلاً «دو واحد طبقهٔ پنجم» یا «تا ۳۰٪ ارزش پروژه»"><Input value={f.values.tradableNote} onChange={(v) => f.set('tradableNote', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

function AddUnits(props: { projectId: number; onDone: () => void }) {
  const f = useForm({ floor: '', count: '1', areaM2: '', baseValueRials: null as number | null, first: '' });
  return (
    <form className="mb-3 space-y-2 rounded-ctl bg-sunken p-3" onSubmit={f.submit(async (v, key) => {
      const n = Math.max(1, Math.min(50, Number(v.count) || 1));
      const units = Array.from({ length: n }, (_, i) => ({ floor: Number(v.floor), title: `${v.first || 'واحد'} ${fa(i + 1)}`, areaM2: v.areaM2 ? Number(v.areaM2) : undefined, baseValueRials: v.baseValueRials ?? 0 }));
      await post('projects.units', { id: props.projectId }, { units }, key);
      props.onDone();
    })}>
      <div className="grid grid-cols-2 gap-2">
        <Field label="طبقه" error={f.errors.units}><Input value={f.values.floor} onChange={(v) => f.set('floor', v)} inputMode="numeric" dir="ltr" /></Field>
        <Field label="چند واحد"><Input value={f.values.count} onChange={(v) => f.set('count', v)} inputMode="numeric" dir="ltr" /></Field>
      </div>
      <Field label="نام (مثل: واحد طبقهٔ ۶)"><Input value={f.values.first} onChange={(v) => f.set('first', v)} /></Field>
      <Field label="متراژ هر واحد (م²)"><Input value={f.values.areaM2} onChange={(v) => f.set('areaM2', v)} inputMode="decimal" dir="ltr" /></Field>
      <Field label="ارزش پایه هر واحد"><MoneyInput rials={f.values.baseValueRials} onChange={(v) => f.set('baseValueRials', v)} /></Field>
      <FormError message={f.errors.form} />
      <Button type="submit" busy={f.busy}>{UI_LABEL.add}</Button>
    </form>
  );
}

/** The project's shared spaces («مشاعات»): shown as chips; staff who may edit the project change them in place, with undo. */
function Amenities(props: { projectId: number; items: string[]; canEdit: boolean; onDone: () => void }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(props.items);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async (next: string[], before: string[]) => {
    setBusy(true);
    try {
      await post('projects.amenities', { id: props.projectId }, { amenities: next });
      setEdit(false); props.onDone();
      toast({ tone: 'ok', text: 'مشاعات ثبت شد', undo: async () => { await post('projects.amenities', { id: props.projectId }, { amenities: before }); props.onDone(); } });
    } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const options = [...AMENITY_OPTIONS, ...v.filter((a) => !AMENITY_OPTIONS.includes(a))].map((a) => ({ value: a, label: a }));
  return (
    <Card title={UNIT_EXTRA_LABEL.amenities} actions={props.canEdit && !edit ? <Button variant="secondary" onClick={() => { setV(props.items); setEdit(true); }}>{UI_LABEL.edit}</Button> : undefined}>
      {!edit ? (
        props.items.length ? <ul className="flex flex-wrap gap-1">{props.items.map((a) => <li key={a}><Badge tone="neutral"><Icon of="amenity" size="badge" />{a}</Badge></li>)}</ul> : <p className="text-sm text-muted">ثبت نشده.</p>
      ) : (
        <div className="space-y-3">
          <Chips label={UNIT_EXTRA_LABEL.amenities} options={options} value={v} onChange={setV} />
          <div className="flex items-end gap-2">
            <div className="flex-1"><Field label="مورد دیگر"><Input value={other} onChange={setOther} /></Field></div>
            <Button variant="secondary" icon="add" disabled={other.trim().length < 2} onClick={() => { const t = other.trim(); if (!v.includes(t)) setV([...v, t]); setOther(''); }}>{UI_LABEL.add}</Button>
          </div>
          <div className="flex gap-2">
            <Button busy={busy} onClick={() => void save(v, props.items)}>{UI_LABEL.save}</Button>
            <Button variant="secondary" onClick={() => setEdit(false)}>{UI_LABEL.close}</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
