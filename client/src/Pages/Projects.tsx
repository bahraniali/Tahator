/**
 * Projects and assets: a builder's projects with progress, and every asset that can be bartered —
 * units under construction, ready property, land, participation shares and other assets.
 *
 * Rules: an asset shows how much of it is already committed to deals (in percent), so one unit is never promised twice;
 * a unit under construction belongs to a project, other assets may not.
 * Never: lets an asset be bartered beyond its free share (the server refuses; the page shows the free share first).
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { DateField, Badge, Button, DataList, Dialog, Empty, ErrorBox, Field, FormError, Input, Money, MoneyInput, PageHeader, Select, Skeleton, Tabs, useForm, useLoad } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { ASSET_KIND_LABEL, ASSET_STATUS_LABEL } from '../../../shared/glossary.ts';
import { showDay } from '../../../shared/time.ts';
import { usePageData } from '../lib/page.ts';

interface Project { id: number; name: string; city: string | null; permitNo: string | null; progressPct: number; plannedDeliveryDay: string | null; builderName: string; builderPartyId: number; assetCount: number; committedCount: number }
interface Asset { id: number; projectId: number | null; ownerPartyId: number; ownerName: string; kind: string; title: string; uniqueId: string | null; areaM2x100: number | null; floor: number | null; baseValueRials: number; status: string; committedBp: number }
interface PartyOpt { id: number; name: string; roles: string[]; isPlatform: boolean }

const pct = (bp: number) => `${(bp / 100).toLocaleString('fa-IR', { maximumFractionDigits: 2 })}٪`;

export function Projects() {
  const me = useMe();
  const [tab, setTab] = useState('projects');
  const projects = usePageData<Project[]>('projects');
  const assets = usePageData<Asset[]>('assets');
  const [newProject, setNewProject] = useState(false);
  const [newAsset, setNewAsset] = useState(false);
  return (
    <div>
      <PageHeader title="پروژه‌ها و دارایی‌ها" subtitle="هر دارایی سازنده که می‌تواند در تهاتر بیاید: واحد در حال ساخت، ملک آماده، زمین، سهم مشارکت و…"
        actions={can(me, 'projects.write') ? <>
          <Button variant="secondary" onClick={() => setNewProject(true)}>پروژه تازه</Button>
          <Button onClick={() => setNewAsset(true)}>دارایی تازه</Button>
        </> : undefined} />
      <Tabs tabs={[{ key: 'projects', label: 'پروژه‌ها', count: projects.data?.length }, { key: 'assets', label: 'دارایی‌ها', count: assets.data?.length }]} active={tab} onChange={setTab} />
      {tab === 'projects' && (projects.error ? <ErrorBox message={projects.error} retry={projects.reload} /> : !projects.data ? <Skeleton /> : (
        <DataList rows={projects.data} rowKey={(p) => p.id}
          empty={<Empty title="پروژه‌ای ثبت نشده" text="پروژه‌های سازنده‌ها را ثبت کنید تا واحدهایشان قابل تهاتر شود." />}
          columns={[
            { label: 'پروژه', primary: true, cell: (p) => p.name },
            { label: 'سازنده', cell: (p) => p.builderName },
            { label: 'پیشرفت', cell: (p) => <ProgressCell p={p} onDone={projects.reload} /> },
            { label: 'واحدها', cell: (p) => `${p.committedCount.toLocaleString('fa-IR')} در معامله از ${p.assetCount.toLocaleString('fa-IR')}` },
            { label: 'تحویل برنامه‌ای', cell: (p) => showDay(p.plannedDeliveryDay) },
          ]} />
      ))}
      {tab === 'assets' && (assets.error ? <ErrorBox message={assets.error} retry={assets.reload} /> : !assets.data ? <Skeleton /> : (
        <DataList rows={assets.data} rowKey={(a) => a.id}
          empty={<Empty title="دارایی‌ای ثبت نشده" text="واحدها، املاک و زمین‌های سازنده را ثبت کنید." />}
          columns={[
            { label: 'دارایی', primary: true, cell: (a) => a.title },
            { label: 'نوع', cell: (a) => ASSET_KIND_LABEL[a.kind] },
            { label: 'مالک', cell: (a) => a.ownerName },
            { label: 'ارزش پایه', cell: (a) => <Money rials={a.baseValueRials} /> },
            { label: 'واگذارشده', cell: (a) => <span>{pct(a.committedBp)} {a.committedBp >= 10000 && <Badge tone="warn">کامل</Badge>}</span> },
            { label: 'وضعیت', cell: (a) => <Badge tone={a.status === 'free' ? 'ok' : 'warn'}>{ASSET_STATUS_LABEL[a.status]}</Badge> },
          ]} />
      ))}
      <NewProject open={newProject} onClose={() => setNewProject(false)} onDone={() => { setNewProject(false); projects.reload(); }} />
      <NewAsset open={newAsset} projects={projects.data ?? []} onClose={() => setNewAsset(false)} onDone={() => { setNewAsset(false); assets.reload(); projects.reload(); }} />
    </div>
  );
}

function ProgressCell(props: { p: Project; onDone: () => void }) {
  const me = useMe();
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(String(props.p.progressPct));
  const [err, setErr] = useState<string | null>(null);
  if (!edit) return <span>{props.p.progressPct.toLocaleString('fa-IR')}٪ {can(me, 'projects.write') && <button className="ms-1 text-xs text-brand underline" onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); setEdit(true); }}>به‌روز</button>}</span>;
  return (
    <span className="inline-flex items-center gap-1" onClick={(e: { stopPropagation(): void }) => e.stopPropagation()}>
      <input className="w-16 rounded border border-line bg-surface px-1" value={v} onChange={(e: { target: HTMLInputElement }) => setV(e.target.value)} inputMode="numeric" dir="ltr" />
      <button className="text-xs text-brand" onClick={async () => { try { await post('projects.progress', { id: props.p.id }, { progressPct: Number(v) }); setEdit(false); props.onDone(); } catch (e) { setErr((e as Error).message); } }}>ثبت</button>
      {err && <span className="text-xs text-bad">{err}</span>}
    </span>
  );
}

function useParties(open: boolean) {
  return useLoad(() => (open ? get<PartyOpt[]>('parties.list') : Promise.resolve([] as PartyOpt[])), [open]);
}

function NewProject(props: { open: boolean; onClose: () => void; onDone: () => void }) {
  const parties = useParties(props.open);
  const f = useForm({ name: '', city: '', address: '', permitNo: '', builderPartyId: '', progressPct: '0', supervisor: '', plannedDeliveryDay: '' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="پروژه تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('projects.create', {}, { ...v, builderPartyId: Number(v.builderPartyId), progressPct: Number(v.progressPct || 0), plannedDeliveryDay: v.plannedDeliveryDay || undefined }, key); f.reset(); props.onDone(); })}>
        <Field label="نام پروژه" error={f.errors.name}><Input value={f.values.name} onChange={(v) => f.set('name', v)} /></Field>
        <Field label="سازنده" error={f.errors.builderPartyId}><Select value={f.values.builderPartyId} onChange={(v) => f.set('builderPartyId', v)} placeholder="انتخاب کنید" options={(parties.data ?? []).filter((p) => p.roles.includes('builder')).map((p) => ({ value: String(p.id), label: p.name }))} /></Field>
        <Field label="شهر"><Input value={f.values.city} onChange={(v) => f.set('city', v)} /></Field>
        <Field label="نشانی"><Input value={f.values.address} onChange={(v) => f.set('address', v)} /></Field>
        <Field label="شماره پروانه ساخت" error={f.errors.permitNo}><Input value={f.values.permitNo} onChange={(v) => f.set('permitNo', v)} dir="ltr" /></Field>
        <Field label="ناظر پروژه"><Input value={f.values.supervisor} onChange={(v) => f.set('supervisor', v)} /></Field>
        <Field label="پیشرفت فعلی (درصد)" error={f.errors.progressPct}><Input value={f.values.progressPct} onChange={(v) => f.set('progressPct', v)} inputMode="numeric" dir="ltr" /></Field>
        <Field label="تاریخ تحویل برنامه‌ای" error={f.errors.plannedDeliveryDay}><DateField optional yearsAhead={8} value={f.values.plannedDeliveryDay} onChange={(v) => f.set('plannedDeliveryDay', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}

function NewAsset(props: { open: boolean; projects: Project[]; onClose: () => void; onDone: () => void }) {
  const parties = useParties(props.open);
  const f = useForm({ kind: 'unit_under_construction', projectId: '', ownerPartyId: '', title: '', uniqueId: '', areaM2: '', floor: '', baseValueRials: null as number | null });
  const needsProject = f.values.kind === 'unit_under_construction';
  return (
    <Dialog open={props.open} onClose={props.onClose} title="دارایی تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('assets.create', {}, { kind: v.kind, projectId: v.projectId ? Number(v.projectId) : undefined, ownerPartyId: Number(v.ownerPartyId), title: v.title, uniqueId: v.uniqueId || undefined, areaM2: v.areaM2 ? Number(v.areaM2) : undefined, floor: v.floor ? Number(v.floor) : undefined, baseValueRials: v.baseValueRials ?? 0 }, key);
        f.reset(); props.onDone();
      })}>
        <Field label="نوع دارایی" error={f.errors.kind}><Select value={f.values.kind} onChange={(v) => f.set('kind', v)} options={Object.entries(ASSET_KIND_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label={needsProject ? 'پروژه' : 'پروژه (اختیاری)'} error={f.errors.projectId}><Select value={f.values.projectId} onChange={(v) => f.set('projectId', v)} placeholder={needsProject ? 'انتخاب کنید' : 'بدون پروژه'} options={props.projects.map((p) => ({ value: String(p.id), label: p.name }))} /></Field>
        <Field label="مالک" error={f.errors.ownerPartyId}><Select value={f.values.ownerPartyId} onChange={(v) => f.set('ownerPartyId', v)} placeholder="انتخاب کنید" options={(parties.data ?? []).filter((p) => !p.isPlatform).map((p) => ({ value: String(p.id), label: p.name }))} /></Field>
        <Field label="عنوان" error={f.errors.title} hint="مثلاً واحد ۷، طبقه ۳ — یا زمین ۵۰۰ متری شهریار"><Input value={f.values.title} onChange={(v) => f.set('title', v)} /></Field>
        <Field label="شناسه یکتا (پلاک ثبتی یا کد واحد)" error={f.errors.uniqueId} hint="برای جلوگیری از واگذاری دوباره یک دارایی."><Input value={f.values.uniqueId} onChange={(v) => f.set('uniqueId', v)} dir="ltr" /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="متراژ (متر مربع)" error={f.errors.areaM2}><Input value={f.values.areaM2} onChange={(v) => f.set('areaM2', v)} inputMode="decimal" dir="ltr" /></Field>
          <Field label="طبقه"><Input value={f.values.floor} onChange={(v) => f.set('floor', v)} inputMode="numeric" dir="ltr" /></Field>
        </div>
        <Field label="ارزش پایه" error={f.errors.baseValueRials}><MoneyInput rials={f.values.baseValueRials} onChange={(v) => f.set('baseValueRials', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}


