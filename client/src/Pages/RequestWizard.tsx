/**
 * «درخواست تازه»: one wizard for everything incoming (owner's choice 2026-12-14, decision 0043): big cards for the kind (a need by
 * default, a supplier's offer, an asset), the items of a need as a basket with «+ قلم دیگر», ready bundles of the usual items of a
 * stage of building, and how it is paid. Staff pick the party and project; a party on the portal files for itself.
 *
 * Rules: one decision per screen with big cards; every item comes from the goods-and-services table (or «سایر» with a typed name);
 *        the draft stays on the phone until it is sent; the server checks every item and says which one is wrong.
 * A party edits its own request here too (?edit=id, decision 0048) while it is «تازه»: items keep their photos, which can be taken off or
 * replaced; once an expert has started, the page offers «درخواست تغییر» instead.
 * Never: decides who may file for whom (the server does); sends without at least one item.
 */
import { CitySelect } from '../Components/PlacePicker.tsx';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { get, post } from '../lib/api.ts';
import { navigate, useQuery } from '../lib/router.tsx';
import { Button, Card, cx, Dialog, Empty, ErrorBox, Field, FormError, Input, MoneyInput, PageHeader, Segmented, Select, Skeleton, Stepper, Textarea, useForm, useLoad, useToast, WizardFooter } from '../Components/ui.tsx';
import { CategoryPicker, loadCategories, type CategoryNode } from '../Components/CategoryPicker.tsx';
import { AttachedFiles, AttachPicker, uploadAll } from '../Components/Attach.tsx';
import { InlineReason } from '../Components/InlineReason.tsx';
import { NewProject, PartyPicker } from '../Components/QuickCreate.tsx';
import { Icon, type IconName } from '../lib/icons.tsx';
import { can, useMe } from '../main.tsx';
import { DIRECTION_HINT, DIRECTION_LABEL, REQUEST_BUNDLES, UI_LABEL, URGENCY_LABEL } from '../../../shared/glossary.ts';

type Direction = 'need' | 'offer' | 'asset';
interface Item { key: string; categoryId: number | null; name: string; spec: string; qty: string; unit: string; units: string[]; needId?: number | null }
type Draft = {
  direction: Direction; partyId: string; projectId: string; items: Item[]; modes: string[]; urgency: string; note: string;
  categoryId: string; title: string; estValueRials: number | null; region: string;
};
const EMPTY: Draft = { direction: 'need', partyId: '', projectId: '', items: [], modes: ['barter'], urgency: 'normal', note: '', categoryId: '', title: '', estValueRials: null, region: '' };
const KEY = 'tahator.requestWizard';
const fa = (n: number) => n.toLocaleString('fa-IR');
const faDigits = (t: string) => t.replace(/[0-9]/g, (x) => '۰۱۲۳۴۵۶۷۸۹'[Number(x)]!);
const newKey = () => Math.random().toString(36).slice(2);

/** A top group of the table and its icon; groups without their own icon show the goods or service sign. */
const TOP_ICON: Record<string, IconName> = {
  'مصالح پایه': 'catBasics', 'آهن‌آلات': 'catSteel', 'آسانسور': 'catElevator', 'تأسیسات مکانیکی': 'catMechanical', 'تأسیسات برقی': 'catElectrical',
  'در و پنجره': 'catDoors', 'رنگ و پوشش': 'catFinish', 'کاشی و کفپوش': 'catFinish', 'نما و سنگ': 'catFacade',
};
const iconOf = (n: CategoryNode | undefined): IconName => (n ? TOP_ICON[n.name] ?? (n.kind === 'service' ? 'kindService' : 'category') : 'otherItem');
const BUNDLE_ICON: Record<string, IconName> = { skeleton: 'catSteel', walls: 'catBasics', mechanical: 'catMechanical', electrical: 'catElectrical', facade: 'catFacade', finishing: 'catFinish', elevator: 'catElevator' };

function restore(): Draft {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Draft> | null;
    if (!d || typeof d !== 'object') return EMPTY;
    return { ...EMPTY, ...d, items: Array.isArray(d.items) ? d.items.filter((i) => i && typeof i.name === 'string') : [] };
  } catch { return EMPTY; }
}

interface OwnRequest {
  id: number; direction: Direction; projectId: number | null; mode: string | null; title: string; description: string | null; categoryId: number | null;
  estValueRials: number | null; region: string | null; urgency: string; status: string; editable: boolean; items: (Omit<Item, 'key'> & { needId: number })[];
}
const draftOf = (r: OwnRequest): Draft => ({
  ...EMPTY, direction: r.direction, projectId: r.projectId ? String(r.projectId) : '', urgency: r.urgency, note: r.description ?? '',
  modes: r.mode === 'both' ? ['cash', 'barter'] : r.mode === 'cash' ? ['cash'] : ['barter'],
  items: r.items.map((i) => ({ ...i, key: `n${i.needId}` })), categoryId: r.categoryId ? String(r.categoryId) : '', title: r.direction === 'need' ? '' : r.title,
  estValueRials: r.estValueRials, region: r.region ?? '',
});

export function RequestWizard() {
  const me = useMe();
  const portal = me.kind === 'party';
  const editId = portal ? Number(useQuery('edit')) || null : null;
  const own = useLoad(() => (editId ? get<OwnRequest>('portal.requestShow', { id: editId }) : Promise.resolve(null)), [editId]);
  if (!editId) return <Wizard />;
  if (own.error) return <ErrorBox message={own.error} retry={own.reload} />;
  if (!own.data) return <Skeleton lines={6} />;
  if (!own.data.editable) return <AskChange r={own.data} />;
  return <Wizard edit={own.data} />;
}

/** A request an expert has already started on: say so, and send what should change as a note to the expert. */
function AskChange(props: { r: OwnRequest }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const send = async (note: string) => {
    setBusy(true);
    try { await post('portal.requestChange', { id: props.r.id }, { note }); toast({ tone: 'ok', text: 'پیام شما به کارشناس رسید.' }); navigate('/'); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title="درخواست تغییر" subtitle={props.r.title} />
      <Card>
        <p className="mb-3 text-sm text-muted">کارشناس کار روی این درخواست را شروع کرده؛ خودِ درخواست عوض نمی‌شود. بنویسید چه چیزی باید تغییر کند تا کارشناس هماهنگ کند.</p>
        <InlineReason label="چه چیزی عوض شود؟" busy={busy} onCancel={() => navigate('/')} onSubmit={(t) => void send(t)} />
      </Card>
    </div>
  );
}

function Wizard(props: { edit?: OwnRequest }) {
  const me = useMe();
  const toast = useToast();
  const portal = me.kind === 'party';
  const edit = props.edit;
  const f = useForm<Draft>(edit ? draftOf(edit) : restore());
  const d = f.values;
  const [step, setStep] = useState(edit ? 1 : 0);
  const [stepErr, setStepErr] = useState('');
  // photos and plans per item, by item key; kept in memory only and sent once the request is saved
  const [itemFiles, setItemFiles] = useState<Record<string, File[]>>({});
  const tree = useLoad(() => loadCategories(), []);
  useEffect(() => { if (!edit) localStorage.setItem(KEY, JSON.stringify(d)); }, [d, edit]);
  // the wizard's own bar takes the place of the round «+» button
  useEffect(() => { document.documentElement.dataset.cartbar = '1'; return () => { delete document.documentElement.dataset.cartbar; }; }, []);
  const steps = portal ? ['نوع', d.direction === 'need' ? 'اقلام' : 'چه چیزی', 'مرور'] : ['نوع', 'طرف', d.direction === 'need' ? 'اقلام' : 'چه چیزی', 'مرور'];
  const what = portal ? 1 : 2;
  const last = steps.length - 1;
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { setStepErr(''); f.set(k, v); };

  const check = (i: number): string => {
    if (!portal && i === 1 && !d.partyId) return d.direction === 'need' ? 'سازنده را انتخاب کنید.' : 'طرف را انتخاب کنید.';
    if (i === what && d.direction === 'need' && !d.items.length) return 'دست‌کم یک قلم اضافه کنید.';
    if (i === what && d.direction !== 'need' && d.title.trim().length < 3) return 'بنویسید چه چیزی عرضه می‌شود.';
    return '';
  };
  const next = () => { const e = check(step); if (e) { setStepErr(e); return; } setStepErr(''); setStep((s) => Math.min(last, s + 1)); window.scrollTo({ top: 0 }); };
  const back = () => { setStepErr(''); setStep((s) => Math.max(0, s - 1)); };
  const goTo = (i: number) => { for (let j = 0; j < i; j++) { const e = check(j); if (e) { setStep(j); setStepErr(e); return; } } setStepErr(''); setStep(i); };

  const send = f.submit(async (v, key) => {
    const body = {
      direction: v.direction, partyId: portal ? undefined : Number(v.partyId) || undefined, projectId: Number(v.projectId) || null, urgency: v.urgency, description: v.note || undefined,
      ...(v.direction === 'need'
        ? { modes: v.modes, items: v.items.map((i) => ({ needId: i.needId ?? null, categoryId: i.categoryId, title: i.categoryId ? '' : i.name, spec: i.categoryId ? i.spec || null : null, qty: i.qty || null, unit: i.qty ? i.unit || i.units[0] || null : null })) }
        : { categoryId: Number(v.categoryId) || undefined, title: v.title, estValueRials: v.estValueRials ?? undefined, region: v.region || undefined }),
    };
    const r = edit
      ? await post<{ itemIds: number[] }>('portal.requestUpdate', { id: edit.id }, { ...body, projectId: Number(v.projectId) || null }, key)
      : await post<{ id: number; itemIds: number[] }>(portal ? 'portal.request' : 'requests.create', {}, body, key);
    if (v.direction === 'need') for (const [i, it] of v.items.entries()) { const id = r.itemIds[i]; if (id && itemFiles[it.key]?.length) await uploadAll('need', id, itemFiles[it.key]!, 'photo'); }
    if (!edit) localStorage.removeItem(KEY);
    setItemFiles({});
    const n = v.direction === 'need' ? v.items.length : 1;
    toast({ tone: 'ok', text: edit ? 'درخواست به‌روز شد.' : v.direction === 'need' ? `درخواست با ${fa(n)} قلم ثبت شد.` : 'درخواست ثبت شد.' });
    f.setValues(EMPTY);
    navigate(portal ? '/' : v.direction === 'need' && me.permissions.includes('offers.write') ? '/needs' : '/requests');
  });
  const sendError = f.errors.form || Object.entries(f.errors).filter(([k, x]) => k !== 'form' && x).map(([, x]) => x)[0] || '';

  return (
    <div className="space-y-4 pb-4">
      <PageHeader title={edit ? 'ویرایش درخواست' : 'درخواست تازه'} actions={!edit && (d.items.length || d.title || d.partyId)
        ? <Button variant="quiet" onClick={() => { f.setValues(EMPTY); setStep(0); localStorage.removeItem(KEY); }}>از نو</Button> : undefined} />
      <Stepper label="گام‌ها" steps={steps} current={step} onStep={edit ? (i) => i > 0 && goTo(i) : goTo} />

      {step === 0 && (
        <Section title="چه می‌خواهید ثبت کنید؟">
          <div role="radiogroup" aria-label="نوع درخواست" className="space-y-3">
            {(['need', 'offer', 'asset'] as const).map((k) => (
              <BigCard key={k} id={`rw-kind-${k}`} radio on={d.direction === k} icon={k === 'need' ? 'needs' : k === 'offer' ? 'catalog' : 'assetOffer'} big={k === 'need'}
                title={DIRECTION_LABEL[k]!} text={k === 'need' ? `${DIRECTION_HINT[k]} · پیش‌فرض` : DIRECTION_HINT[k]!}
                onClick={() => { set('direction', k); setStep(1); }} />
            ))}
          </div>
        </Section>
      )}

      {!portal && step === 1 && <PartyStep d={d} set={set} />}

      {step === what && d.direction === 'need' && (tree.loading && !tree.data ? <Skeleton /> : tree.error ? <ErrorBox message={tree.error} retry={tree.reload} /> :
        <ItemsStep tree={(tree.data ?? []).filter((n) => n.active)} items={d.items} onChange={(x) => set('items', x)} files={itemFiles} onFiles={(k, fl) => setItemFiles((m) => ({ ...m, [k]: fl }))} />)}

      {step === what && d.direction !== 'need' && (
        <Section title={d.direction === 'offer' ? 'چه کالا یا خدمتی عرضه می‌شود؟' : 'چه دارایی‌ای عرضه می‌شود؟'}>
          <Card><div className="space-y-3">
            {d.direction === 'offer' && <Field label="دسته"><CategoryPicker id="rw-offer-cat" value={d.categoryId} onChange={(id) => set('categoryId', id)} /></Field>}
            <Field label="عنوان"><Input id="rw-title" value={d.title} onChange={(v) => set('title', v)} placeholder={d.direction === 'offer' ? 'مثلاً میلگرد ذوب‌آهن سایز ۱۶' : 'مثلاً پژو ۲۰۷ مدل ۱۴۰۲، یا ۱۰ سکهٔ بهار آزادی'} /></Field>
            <Field label="ارزش تقریبی (اختیاری)"><MoneyInput rials={d.estValueRials} onChange={(v) => set('estValueRials', v)} /></Field>
            <Field label="شهر یا استان (اختیاری)"><CitySelect id="rw-region" value={d.region} onChange={(v) => set('region', v)} /></Field>
          </div></Card>
        </Section>
      )}

      {step === last && (
        <ReviewStep d={d} set={set} portal={portal} tree={tree.data ?? []} />
      )}

      {(stepErr || (step === last && sendError)) && <FormError message={stepErr || sendError} />}
      {step > 0 && (
        <WizardFooter step={step} total={steps.length} back={edit && step === 1 ? { label: UI_LABEL.close, onClick: () => navigate('/') } : { label: 'قبلی', onClick: back }}>
          {step < last
            ? <Button onClick={next}>بعدی</Button>
            : <Button icon="send" busy={f.busy} onClick={() => void send()}>{edit ? 'ذخیرهٔ تغییرها' : 'ثبت درخواست'}</Button>}
        </WizardFooter>
      )}
    </div>
  );
}

function Section(props: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div><h2 className="text-xl font-black leading-8">{props.title}</h2>{props.hint && <p className="text-sm text-muted">{props.hint}</p>}</div>
      {props.children}
    </section>
  );
}

/** A big tappable card: icon, a title and one line; `on` marks the chosen one. */
function BigCard(props: { icon: IconName; title: string; text?: string; on?: boolean; onClick: () => void; big?: boolean; radio?: boolean; id?: string; end?: ReactNode }) {
  return (
    <button type="button" id={props.id} onClick={props.onClick} role={props.radio ? 'radio' : undefined} aria-checked={props.radio ? !!props.on : undefined}
      className={cx('press flex w-full items-center gap-3 rounded-card border-2 bg-surface p-4 text-start', props.on ? 'border-brand bg-brand-soft' : 'border-line', props.big && 'min-h-32 flex-col items-start justify-end')}>
      <span className={cx('grid size-12 shrink-0 place-items-center rounded-ctl', props.on ? 'bg-brand text-on-brand' : 'bg-sunken text-ink')}><Icon of={props.icon} size="bar" /></span>
      <span className="min-w-0 flex-1"><span className="block text-base font-black">{props.title}</span>{props.text && <span className="block text-sm text-muted">{props.text}</span>}</span>
      {props.end}
    </button>
  );
}

/** A square tile for a group or an item of the table, two to a row. */
function Tile(props: { icon: IconName; title: string; text?: string; onClick: () => void; on?: boolean }) {
  return (
    <button type="button" onClick={props.onClick}
      className={cx('press flex min-h-28 flex-col justify-between gap-2 rounded-card border-2 bg-surface p-3 text-start', props.on ? 'border-brand bg-brand-soft' : 'border-line')}>
      <Icon of={props.icon} size="bar" className={props.on ? 'text-brand' : ''} />
      <span><span className="block text-[15px] font-black leading-6">{props.title}</span>{props.text && <span className="line-clamp-2 block text-xs text-muted">{props.text}</span>}</span>
    </button>
  );
}

interface ProjectOpt { id: number; name: string; city: string | null; builderPartyId: number }

function PartyStep(props: { d: Draft; set: <K extends keyof Draft>(k: K, v: Draft[K]) => void }) {
  const { d, set } = props;
  const projects = useLoad(() => (d.direction === 'need' && d.partyId ? get<ProjectOpt[]>('projects.list') : Promise.resolve([] as ProjectOpt[])), [d.partyId, d.direction]);
  const own = (projects.data ?? []).filter((p) => p.builderPartyId === Number(d.partyId));
  const me = useMe();
  const [making, setMaking] = useState(false);
  return (
    <Section title={d.direction === 'need' ? 'برای کدام سازنده و پروژه؟' : d.direction === 'offer' ? 'کدام تأمین‌کننده عرضه می‌کند؟' : 'دارایی مال کیست؟'}>
      <Card><Field label={d.direction === 'need' ? 'سازنده' : d.direction === 'offer' ? 'تأمین‌کننده' : 'صاحب دارایی'}>
        <PartyPicker id="rw-party" roles={d.direction === 'need' ? ['builder'] : d.direction === 'offer' ? ['supplier', 'service_provider'] : undefined}
          value={d.partyId} onChange={(v) => { set('partyId', v); set('projectId', ''); }} />
      </Field></Card>
      {d.direction === 'need' && d.partyId && (projects.loading ? <Skeleton lines={2} /> : (
        <div role="radiogroup" aria-label="پروژه" className="space-y-2">
          {own.map((p) => <BigCard key={p.id} radio on={d.projectId === String(p.id)} icon="projects" title={p.name} text={p.city ?? undefined} onClick={() => set('projectId', String(p.id))} />)}
          <BigCard radio on={!d.projectId} icon="otherItem" title={own.length ? 'بدون پروژه' : 'این سازنده هنوز پروژه‌ای ندارد'} text={own.length === 1 ? 'اگر خالی بماند همان یک پروژه انتخاب می‌شود' : own.length ? undefined : 'بدون پروژه هم می‌شود ادامه داد.'} onClick={() => set('projectId', '')} />
          {can(me, 'projects.write') && <button type="button" id="rw-add-project" onClick={() => setMaking(true)}
            className="press flex min-h-14 w-full items-center justify-center gap-2 rounded-card border-2 border-dashed border-brand px-4 font-bold text-brand"><Icon of="add" />افزودن پروژه برای این سازنده</button>}
        </div>
      ))}
      {making && <NewProject open builderPartyId={d.partyId} onClose={() => setMaking(false)} onDone={(id) => { setMaking(false); projects.reload(); set('projectId', String(id)); }} />}
    </Section>
  );
}

/** The basket: one card per item, «+ قلم دیگر», and the ready bundles when it is empty. */
function ItemsStep(props: { tree: CategoryNode[]; items: Item[]; onChange: (x: Item[]) => void; files: Record<string, File[]>; onFiles: (key: string, f: File[]) => void }) {
  const [adding, setAdding] = useState<Item | null>(null);
  const [bundle, setBundle] = useState<string | null>(null);
  const byId = useMemo(() => new Map(props.tree.flatMap((t) => [t, ...t.children]).map((n) => [n.id, n])), [props.tree]);
  const topOf = (id: number | null) => { const n = id ? byId.get(id) : undefined; return n?.parentId ? byId.get(n.parentId) : n; };
  const save = (it: Item) => props.onChange(props.items.some((x) => x.key === it.key) ? props.items.map((x) => (x.key === it.key ? it : x)) : [...props.items, it]);
  const blank = (): Item => ({ key: newKey(), categoryId: null, name: '', spec: '', qty: '', unit: '', units: [] });
  return (
    <Section title="چه چیزهایی لازم است؟" hint="هر قلم جدا قیمت گرفته می‌شود و راه خودش را تا توافق می‌رود.">
      {props.items.length > 0 && (
        <ul className="space-y-2" aria-label="اقلام این درخواست">
          {props.items.map((it, i) => (
            <li key={it.key} className="flex items-center gap-2 rounded-card border-2 border-line bg-surface p-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-ctl bg-sunken"><Icon of={iconOf(topOf(it.categoryId))} /></span>
              <button type="button" className="press min-w-0 flex-1 text-start" onClick={() => setAdding(it)}>
                <span className="block font-black">{it.name}{it.spec ? ` ${it.spec}` : ''}</span>
                <span className="block text-sm text-muted">{it.qty ? `${faDigits(it.qty)} ${it.unit || it.units[0] || ''}` : 'مقدار را بعداً کارشناس می‌پرسد'}</span>
                {!!props.files[it.key]?.length && <span className="flex items-center gap-1 text-xs text-brand"><Icon of="attachment" size="badge" />{fa(props.files[it.key]!.length)} پیوست</span>}
              </button>
              <button type="button" className="press grid size-11 place-items-center rounded-ctl text-muted" aria-label={`برداشتن ${it.name}`}
                onClick={() => props.onChange(props.items.filter((x) => x.key !== it.key))}><Icon of="remove" /></button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" id="rw-add-item" onClick={() => setAdding(blank())}
        className="press flex min-h-16 w-full items-center justify-center gap-2 rounded-card border-2 border-dashed border-line font-black text-brand">
        <Icon of="add" />{props.items.length ? 'قلم دیگر' : 'افزودن قلم'}
      </button>
      <div>
        <p className="mb-2 text-sm font-bold text-muted">{props.items.length ? 'یا از یک بستهٔ آماده اضافه کنید' : 'یا از یک بستهٔ آماده شروع کنید'}</p>
        <div className="grid grid-cols-2 gap-2">
          {REQUEST_BUNDLES.map((b) => {
            const n = b.items.filter((name) => findItem(props.tree, name)).length;
            return n ? <Tile key={b.key} icon={BUNDLE_ICON[b.key] ?? 'bundle'} title={b.label} text={`${fa(n)} قلم`} onClick={() => setBundle(b.key)} /> : null;
          })}
        </div>
      </div>
      {adding && <ItemSheet tree={props.tree} item={adding} files={props.files[adding.key] ?? []} onClose={() => setAdding(null)} onSave={(it, fl) => { save(it); props.onFiles(it.key, fl); setAdding(null); }} />}
      {bundle && <BundleSheet tree={props.tree} bundleKey={bundle} have={props.items} onClose={() => setBundle(null)} onAdd={(list) => { props.onChange([...props.items, ...list]); setBundle(null); }} />}
    </Section>
  );
}

function findItem(tree: CategoryNode[], name: string): CategoryNode | undefined {
  for (const t of tree) { const c = t.children.find((x) => x.active && x.name === name); if (c) return c; }
  return undefined;
}
const itemOf = (n: CategoryNode): Item => ({ key: newKey(), categoryId: n.id, name: n.name, spec: '', qty: '', unit: n.units[0] ?? '', units: n.units });

/** Adding or changing one item: the group as big tiles, then the item, then what exactly and how much. */
function ItemSheet(props: { tree: CategoryNode[]; item: Item; files: File[]; onClose: () => void; onSave: (it: Item, files: File[]) => void }) {
  const [it, setIt] = useState<Item>(props.item);
  const [files, setFiles] = useState<File[]>(props.files);
  const editing = !!props.item.name;
  const [kind, setKind] = useState<'goods' | 'service'>('goods');
  const [top, setTop] = useState<CategoryNode | null>(null);
  const [other, setOther] = useState(false);
  const [err, setErr] = useState('');
  const picked = editing || !!it.categoryId || other;
  const ok = () => {
    if (!it.name.trim() || it.name.trim().length < 2) return setErr('نام کالا یا خدمت را بنویسید.');
    if (it.qty && !(Number(it.qty.replace(/[۰-۹]/g, (x) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(x))).replace(/[٫,]/g, '.')) > 0)) return setErr('مقدار را به عدد بنویسید.');
    props.onSave({ ...it, name: it.name.trim(), spec: it.spec.trim(), qty: it.qty.trim() }, files);
  };
  return (
    <Dialog open sheet title={editing ? 'ویرایش قلم' : top ? top.name : 'قلم تازه'} onClose={props.onClose}>
      {!picked && !top && (
        <div className="space-y-3">
          <Segmented label="کالا یا خدمت" active={kind} onChange={(k) => setKind(k as 'goods')} options={[{ key: 'goods', label: 'کالا' }, { key: 'service', label: 'خدمت' }]} />
          <div className="grid grid-cols-2 gap-2">
            {props.tree.filter((t) => t.kind === kind).map((t) => <Tile key={t.id} icon={iconOf(t)} title={t.name} text={t.children.filter((c) => c.active).slice(0, 3).map((c) => c.name).join('، ')} onClick={() => setTop(t)} />)}
            <Tile icon="otherItem" title="سایر" text="در فهرست نیست؛ نامش را می‌نویسم" onClick={() => { setOther(true); setIt({ ...it, categoryId: null, units: [] }); }} />
          </div>
        </div>
      )}
      {!picked && top && (
        <div className="space-y-3">
          <button type="button" className="press min-h-11 text-sm font-bold text-brand" onClick={() => setTop(null)}>همهٔ گروه‌ها</button>
          <div className="grid grid-cols-2 gap-2">
            {top.children.filter((c) => c.active).map((c) => <Tile key={c.id} icon={iconOf(top)} title={c.name} text={c.units.join('، ')} onClick={() => setIt({ ...itemOf(c), key: it.key })} />)}
          </div>
        </div>
      )}
      {picked && (
        <div className="space-y-3">
          {it.categoryId
            ? <Field label="مشخصات (اختیاری)" hint={`عنوان: ${it.name}${it.spec.trim() ? ` ${it.spec.trim()}` : ''}`}><Input id="rw-spec" value={it.spec} onChange={(v) => setIt({ ...it, spec: v })} placeholder="مثلاً سایز ۱۶، ۸ نفره" /></Field>
            : <Field label="نام کالا یا خدمت"><Input id="rw-name" value={it.name} onChange={(v) => setIt({ ...it, name: v })} placeholder="مثلاً درب ضدحریق" /></Field>}
          <Field label="مقدار (اختیاری)">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1"><Input id="rw-qty" inputMode="decimal" value={it.qty} onChange={(v) => setIt({ ...it, qty: v })} placeholder="عدد" /></div>
              {it.units.length > 0
                ? <div className="shrink-0"><Select id="rw-unit" label="واحد" value={it.unit || it.units[0]!} onChange={(v) => setIt({ ...it, unit: v })} options={it.units.map((u) => ({ value: u, label: u }))} /></div>
                : <div className="w-28 shrink-0"><Input id="rw-unit" value={it.unit} onChange={(v) => setIt({ ...it, unit: v })} placeholder="واحد" /></div>}
            </div>
          </Field>
          {it.needId ? <AttachedFiles ownerType="need" ownerId={it.needId} label="عکس و نقشه‌های فرستاده‌شده" /> : null}
          <AttachPicker files={files} onChange={setFiles} label={it.needId ? 'عکس یا نقشهٔ دیگر' : 'عکس یا نقشه (اختیاری)'} hint="مثلاً نقشهٔ موتورخانه یا عکس نمونه؛ قیمت دقیق‌تر می‌شود." />
          {err && <FormError message={err} />}
          <Button className="w-full" icon={editing ? 'selected' : 'add'} onClick={ok}>{editing ? UI_LABEL.save : 'افزودن به درخواست'}</Button>
        </div>
      )}
    </Dialog>
  );
}

/** A ready bundle: its items as cards to tick, each with an amount; the ones already in the basket start unticked. */
function BundleSheet(props: { tree: CategoryNode[]; bundleKey: string; have: Item[]; onClose: () => void; onAdd: (list: Item[]) => void }) {
  const b = REQUEST_BUNDLES.find((x) => x.key === props.bundleKey)!;
  const nodes = b.items.map((name) => findItem(props.tree, name)).filter((n): n is CategoryNode => !!n);
  const [rows, setRows] = useState(() => nodes.map((n) => ({ ...itemOf(n), on: !props.have.some((h) => h.categoryId === n.id) })));
  const count = rows.filter((r) => r.on).length;
  if (!nodes.length) return <Dialog open sheet title={b.label} onClose={props.onClose}><Empty title="اقلام این بسته در فهرست نیست" /></Dialog>;
  return (
    <Dialog open sheet title={b.label} onClose={props.onClose}>
      <p className="mb-3 text-sm text-muted">کدام‌ها لازم است؟ مقدار را هم اگر می‌دانید بنویسید.</p>
      <ul className="space-y-2">
        {rows.map((r, i) => (
          <li key={r.key} className={cx('flex items-center gap-2 rounded-card border-2 p-2', r.on ? 'border-brand bg-brand-soft' : 'border-line')}>
            <button type="button" role="checkbox" aria-checked={r.on} className="press flex min-h-11 min-w-0 flex-1 items-center gap-2 text-start"
              onClick={() => setRows(rows.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}>
              <span className={cx('grid size-7 shrink-0 place-items-center rounded-lg border-2', r.on ? 'border-brand bg-brand text-on-brand' : 'border-line')}>{r.on && <Icon of="selected" size="badge" />}</span>
              <span className="font-bold">{r.name}</span>
            </button>
            {r.on && <div className="w-24 shrink-0"><Input inputMode="decimal" value={r.qty} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, qty: v } : x)))} placeholder={r.units[0] ?? 'مقدار'} /></div>}
          </li>
        ))}
      </ul>
      <Button className="mt-3 w-full" icon="add" disabled={!count} onClick={() => props.onAdd(rows.filter((r) => r.on).map(({ on: _o, ...x }) => x))}>
        {count ? `افزودن ${fa(count)} قلم` : 'قلمی انتخاب نشده'}
      </Button>
    </Dialog>
  );
}

function ReviewStep(props: { d: Draft; set: <K extends keyof Draft>(k: K, v: Draft[K]) => void; portal: boolean; tree: CategoryNode[] }) {
  const { d, set } = props;
  const mode = d.modes.length === 2 ? 'both' : d.modes[0] ?? 'barter';
  return (
    <Section title="پرداخت و مرور">
      {d.direction === 'need' && (
        <div role="radiogroup" aria-label="پرداخت" className="space-y-2">
          <BigCard radio id="rw-pay-barter" on={mode === 'barter'} icon="payBarter" title="تهاتری" text="با ملک یا دارایی سازنده" onClick={() => set('modes', ['barter'])} />
          <BigCard radio id="rw-pay-cash" on={mode === 'cash'} icon="payCash" title="نقدی" onClick={() => set('modes', ['cash'])} />
          <BigCard radio id="rw-pay-both" on={mode === 'both'} icon="share" title="هر دو" text="بخشی نقد، بخشی تهاتر؛ هر پیشنهادی را می‌پذیرد" onClick={() => set('modes', ['cash', 'barter'])} />
        </div>
      )}
      <Field label="فوریت"><Segmented label="فوریت" active={d.urgency} onChange={(v) => set('urgency', v)} options={Object.entries(URGENCY_LABEL).map(([key, label]) => ({ key, label }))} /></Field>
      <Field label="توضیح (اختیاری)"><Textarea value={d.note} onChange={(v) => set('note', v)} /></Field>
      <Card title={d.direction === 'need' ? `${fa(d.items.length)} قلم` : DIRECTION_LABEL[d.direction]}>
        <ul className="divide-y divide-line text-sm">
          {d.direction === 'need'
            ? d.items.map((i) => <li key={i.key} className="flex justify-between gap-2 py-2"><span>{i.name}{i.spec ? ` ${i.spec}` : ''}</span><span className="text-muted">{i.qty ? `${faDigits(i.qty)} ${i.unit || i.units[0] || ''}` : '—'}</span></li>)
            : <li className="py-2">{d.title}</li>}
        </ul>
      </Card>
    </Section>
  );
}
