/**
 * Projects and assets: a builder's projects with progress, and every asset that can be bartered —
 * units under construction, ready property, land, participation shares, and any other type set in «انواع دارایی» (car, coin, dollar, rebar…);
 * a new asset starts from big type cards, then a form built from that type's attributes (decision 0044).
 *
 * Rules: an asset shows how much of it is already committed to deals (in percent), so one unit is never promised twice;
 * a unit under construction belongs to a project, other assets may not.
 * Never: lets an asset be bartered beyond its free share (the server refuses; the page shows the free share first).
 */
import { useEffect, useState } from 'react';
import { post } from '../lib/api.ts';
import { Badge, Button, DataList, Dialog, Empty, ErrorBox, Field, FormError, Input, Money, MoneyInput, PageHeader, Select, Skeleton, Tabs, useForm } from '../Components/ui.tsx';
import { navigate, useQuery } from '../lib/router.tsx';
import { can, useMe } from '../main.tsx';
import { Icon } from '../lib/icons.tsx';
import { FAMILY_ICON, loadAssetTypes, type AssetAttr, type AssetType } from '../Components/AssetTypes.ts';
import { ASSET_KIND_LABEL, ASSET_STATUS_LABEL, NAV_LABEL, REVIEW_STATUS_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { showDay } from '../../../shared/time.ts';
import { usePageData } from '../lib/page.ts';
import { PartyPicker, ProjectPicker } from '../Components/QuickCreate.tsx';
import { ReviewQueue } from '../Components/ReviewQueue.tsx';

interface Project { id: number; name: string; city: string | null; reviewStatus?: string; permitNo: string | null; progressPct: number; plannedDeliveryDay: string | null; builderName: string; builderPartyId: number; assetCount: number; committedCount: number }
interface Asset { reviewStatus?: string; typeName: string | null; measureUnit: string | null; family: string | null; quantity: number | null; attrs: { key: string; label: string; value: string }[]; id: number; projectId: number | null; ownerPartyId: number; ownerName: string; kind: string; title: string; uniqueId: string | null; areaM2x100: number | null; floor: number | null; baseValueRials: number; status: string; committedBp: number }

const pct = (bp: number) => `${(bp / 100).toLocaleString('fa-IR', { maximumFractionDigits: 2 })}٪`;

export function Projects() {
  const me = useMe();
  const [tab, setTab] = useState('projects');
  const projects = usePageData<Project[]>('projects');
  const assets = usePageData<Asset[]>('assets');
  const wantNew = useQuery('new') === '1';
  useEffect(() => { if (wantNew) navigate('/project-wizard', true); }, [wantNew]);
  const [newAsset, setNewAsset] = useState(false);
  return (
    <div>
      <PageHeader title={NAV_LABEL.projects}
        actions={can(me, 'projects.write') ? <>
          <Button variant="secondary" onClick={() => navigate('/project-wizard')}>پروژه تازه</Button>
          <Button onClick={() => setNewAsset(true)}>دارایی تازه</Button>
          {can(me, 'settings.write') && <Button variant="quiet" icon="assetTypes" onClick={() => navigate('/settings/asset-types')}>انواع دارایی</Button>}
        </> : undefined} />
      {can(me, 'projects.write') && <ReviewQueue kinds={['project', 'asset']} onChange={() => { projects.reload(); assets.reload(); }} />}
      <Tabs tabs={[{ key: 'projects', label: 'پروژه‌ها', count: projects.data?.length }, { key: 'assets', label: 'دارایی‌ها', count: assets.data?.length }]} active={tab} onChange={setTab} />
      {tab === 'projects' && (projects.error ? <ErrorBox message={projects.error} retry={projects.reload} /> : !projects.data ? <Skeleton /> : (
        <DataList rows={projects.data} rowKey={(p) => p.id} onRow={(p) => navigate(`/projects/${p.id}`)}
          empty={<Empty icon="projects" title="هنوز پروژه‌ای ثبت نشده" action={can(me, 'projects.write') ? <Button icon="add" onClick={() => navigate('/project-wizard')}>افزودن پروژه</Button> : undefined} />}
          columns={[
            { label: 'پروژه', primary: true, cell: (p) => <>{p.name} {p.reviewStatus && p.reviewStatus !== 'ok' && <Badge tone={p.reviewStatus === 'rejected' ? 'bad' : 'warn'}>{REVIEW_STATUS_LABEL[p.reviewStatus]}</Badge>}</> },
            { label: 'سازنده', cell: (p) => p.builderName },
            { label: 'پیشرفت', cell: (p) => <ProgressCell p={p} onDone={projects.reload} /> },
            { label: 'در معامله / واحدها', cell: (p) => `${p.committedCount.toLocaleString('fa-IR')}/${p.assetCount.toLocaleString('fa-IR')}` },
            { label: 'تحویل', cell: (p) => showDay(p.plannedDeliveryDay) },
          ]} />
      ))}
      {tab === 'assets' && (assets.error ? <ErrorBox message={assets.error} retry={assets.reload} /> : !assets.data ? <Skeleton /> : (
        <DataList rows={assets.data} rowKey={(a) => a.id}
          empty={<Empty icon="projects" title="هنوز دارایی‌ای ثبت نشده" action={can(me, 'projects.write') ? <Button icon="add" onClick={() => setNewAsset(true)}>افزودن دارایی</Button> : undefined} />}
          columns={[
            { label: 'دارایی', primary: true, cell: (a) => a.title },
            { label: 'نوع', cell: (a) => a.typeName ?? ASSET_KIND_LABEL[a.kind] },
            { label: 'مقدار', cell: (a) => (a.quantity != null && a.measureUnit ? `${a.quantity.toLocaleString('fa-IR', { maximumFractionDigits: 2 })} ${a.measureUnit}` : '—') },
            { label: 'ویژگی‌ها', cell: (a) => a.attrs.filter((x) => x.key !== 'area').slice(0, 3).map((x) => `${x.label}: ${x.value}`).join('، ') || '—' },
            { label: 'مالک', cell: (a) => a.ownerName },
            { label: 'ارزش پایه', cell: (a) => <Money rials={a.baseValueRials} /> },
            { label: 'واگذارشده', cell: (a) => <span>{pct(a.committedBp)} {a.committedBp >= 10000 && <Badge tone="warn">کامل</Badge>}</span> },
            { label: 'وضعیت', cell: (a) => a.reviewStatus && a.reviewStatus !== 'ok' ? <Badge tone={a.reviewStatus === 'rejected' ? 'bad' : 'warn'}>{REVIEW_STATUS_LABEL[a.reviewStatus]}</Badge> : <Badge tone={a.status === 'free' ? 'ok' : 'warn'}>{ASSET_STATUS_LABEL[a.status]}</Badge> },
          ]} />
      ))}
      <NewAsset open={newAsset} onClose={() => setNewAsset(false)} onDone={() => { setNewAsset(false); assets.reload(); projects.reload(); }} />
    </div>
  );
}

function ProgressCell(props: { p: Project; onDone: () => void }) {
  const me = useMe();
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(String(props.p.progressPct));
  const [err, setErr] = useState<string | null>(null);
  if (!edit) return <span>{props.p.progressPct.toLocaleString('fa-IR')}٪ {can(me, 'projects.write') && <button className="ms-1 min-h-11 px-1 text-xs text-brand underline" onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); setEdit(true); }}>تغییر</button>}</span>;
  return (
    <span className="inline-flex items-center gap-1" onClick={(e: { stopPropagation(): void }) => e.stopPropagation()}>
      <input className="w-16 rounded border border-field bg-surface px-1" value={v} onChange={(e: { target: HTMLInputElement }) => setV(e.target.value)} inputMode="numeric" dir="ltr" />
      <button className="text-xs text-brand" onClick={async () => { try { await post('projects.progress', { id: props.p.id }, { progressPct: Number(v) }); setEdit(false); props.onDone(); } catch (e) { setErr((e as Error).message); } }}>{UI_LABEL.save}</button>
      {err && <span className="text-xs text-bad">{err}</span>}
    </span>
  );
}

/** «دارایی تازه»: type cards, then that type's form. `own` is the portal's way (decision 0048): the owner is the party itself, its projects only. */
export function NewAsset(props: { open: boolean; onClose: () => void; onDone: () => void; own?: { id: number; name: string }[] }) {
  const [type, setType] = useState<AssetType | null>(null);
  const types = useLoadTypes(props.open);
  const close = () => { setType(null); props.onClose(); };
  return (
    <Dialog open={props.open} onClose={close} title={type ? `دارایی تازه: ${type.name}` : 'چه دارایی‌ای؟'}>
      {!type ? (
        types.error ? <ErrorBox message={types.error} retry={types.retry} /> : !types.data ? <Skeleton lines={4} /> : (
          <div className="grid grid-cols-2 gap-2" role="list" aria-label="نوع دارایی">
            {types.data.map((t) => (
              <button key={t.id} type="button" role="listitem" id={`asset-type-${t.key}`} onClick={() => setType(t)}
                className="press flex min-h-24 flex-col items-start gap-2 rounded-card border border-line bg-surface p-3 text-start hover:border-brand">
                <span className="grid size-11 place-items-center rounded-ctl bg-brand-soft text-brand"><Icon of={FAMILY_ICON[t.family] ?? 'assetOffer'} size="bar" /></span>
                <span className="font-semibold leading-tight">{t.name}</span>
                <span className="text-xs text-muted">به {t.measureUnit}</span>
              </button>
            ))}
          </div>
        )
      ) : <AssetForm key={type.id} type={type} open={props.open} own={props.own} onBack={() => setType(null)} onClose={close} onDone={() => { setType(null); props.onDone(); }} />}
    </Dialog>
  );
}

function useLoadTypes(active: boolean) {
  const [data, setData] = useState<AssetType[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => { if (active) loadAssetTypes(n > 0).then(setData, (e: Error) => setError(e.message)); }, [active, n]);
  return { data, error, retry: () => { setError(null); setN((x) => x + 1); } };
}

const TITLE_HINT: Record<string, string> = { real_estate: 'واحد ۷، طبقه ۳', share: 'سهم مشارکت پروژهٔ …', vehicle: 'پژو ۲۰۷ سفید', precious_metal: '۱۰ سکهٔ بهار آزادی', currency: '۵٬۰۰۰ دلار', commodity: '۲۰ تن میلگرد ۱۴', equipment: 'بیل مکانیکی', receivable: 'چک …' };

function AssetForm(props: { type: AssetType; open: boolean; onBack: () => void; onClose: () => void; onDone: () => void; own?: { id: number; name: string }[] }) {
  const t = props.type;
  const realEstate = t.family === 'real_estate';
  const askQuantity = !realEstate && t.family !== 'share';
  const f = useForm({ projectId: '', ownerPartyId: '', title: '', uniqueId: '', quantity: '', baseValueRials: null as number | null, attrs: {} as Record<string, string> });
  const setAttr = (k: string, v: string) => f.set('attrs', { ...f.values.attrs, [k]: v });
  return (
    <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
      const attrs = Object.fromEntries(Object.entries(v.attrs).filter(([, x]) => x !== ''));
      await post('assets.create', {}, { typeId: t.id, projectId: v.projectId ? Number(v.projectId) : undefined, ownerPartyId: props.own ? undefined : Number(v.ownerPartyId), title: v.title, uniqueId: v.uniqueId || undefined, quantity: v.quantity ? Number(v.quantity) : undefined, attrs, baseValueRials: v.baseValueRials ?? 0 }, key);
      f.reset(); props.onDone();
    })}>
      <button type="button" onClick={props.onBack} className="press flex min-h-11 w-full items-center gap-2 rounded-ctl bg-sunken px-3 text-sm">
        <Icon of={FAMILY_ICON[t.family] ?? 'assetOffer'} /> <span className="font-semibold">{t.name}</span> <span className="ms-auto text-brand">تغییر نوع</span>
      </button>
      {(realEstate || t.needsProject) && (
        <Field label={t.needsProject ? 'پروژه' : 'پروژه (اگر واحد پروژه است)'} error={f.errors.projectId}>
          {props.own ? <Select value={f.values.projectId} onChange={(v) => f.set('projectId', v)} placeholder={t.needsProject ? UI_LABEL.choose : 'بدون پروژه'} options={props.own.map((p) => ({ value: String(p.id), label: p.name }))} />
            : <ProjectPicker active={props.open} value={f.values.projectId} onChange={(v) => f.set('projectId', v)} placeholder={t.needsProject ? UI_LABEL.choose : 'بدون پروژه'} />}
        </Field>
      )}
      {!props.own && <Field label="مالک" error={f.errors.ownerPartyId}><PartyPicker active={props.open} value={f.values.ownerPartyId} onChange={(v) => f.set('ownerPartyId', v)} /></Field>}
      <Field label="عنوان" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} placeholder={TITLE_HINT[t.family]} /></Field>
      {askQuantity && <Field label={t.divisible ? `مقدار (${t.measureUnit})` : `تعداد (${t.measureUnit})، اگر بیش از یکی است`} error={f.errors.quantity}><Input value={f.values.quantity} onChange={(v) => f.set('quantity', v)} inputMode={t.divisible ? 'decimal' : 'numeric'} dir="ltr" /></Field>}
      {t.attrs.map((a) => <AttrField key={a.id} attr={a} value={f.values.attrs[a.key] ?? ''} onChange={(v) => setAttr(a.key, v)} error={f.errors[`attrs.${a.key}`]} />)}
      <Field label="شناسهٔ یکتا (اختیاری)" hint="هر شناسه فقط یک بار ثبت می‌شود." error={f.errors.uniqueId}><Input value={f.values.uniqueId} onChange={(v) => f.set('uniqueId', v)} dir="ltr" /></Field>
      <Field label="ارزش کل" error={f.errors.baseValueRials}><MoneyInput rials={f.values.baseValueRials} onChange={(v) => f.set('baseValueRials', v)} /></Field>
      <FormError message={f.errors.form || f.errors.typeId} />
      <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
    </form>
  );
}

function AttrField(props: { attr: AssetAttr; value: string; onChange: (v: string) => void; error?: string }) {
  const a = props.attr;
  const label = a.required ? a.label : `${a.label} (اختیاری)`;
  if (a.kind === 'bool') return (
    <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={props.value === '1'} onChange={() => props.onChange(props.value === '1' ? '' : '1')} />{a.label}</label>
  );
  return (
    <Field label={label} error={props.error}>
      {a.kind === 'choice' ? <Select value={props.value} onChange={props.onChange} placeholder={UI_LABEL.choose} options={a.choices.map((c) => ({ value: c, label: c }))} />
        : <Input value={props.value} onChange={props.onChange} type={a.kind === 'date' ? 'date' : 'text'} inputMode={a.kind === 'int' ? 'numeric' : a.kind === 'decimal' || a.kind === 'rials' ? 'decimal' : undefined} dir={a.kind === 'text' ? undefined : 'ltr'} />}
    </Field>
  );
}
