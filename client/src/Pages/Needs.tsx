/**
 * «نیازها»: every open need of every builder, each with the one next step it waits for; a new need in one short form (decision 0037).
 *
 * Rules: the step label comes from the server (needStep); «مال من» shows the needs whose owner I am; the list is the place to start the day after «کارهای من».
 * Never: decides a need's step here; shows a closed need as open.
 */
import { useState } from 'react';
import { ApiError, post } from '../lib/api.ts';
import { Link, navigate, useQuery } from '../lib/router.tsx';
import { Badge, Button, Chips, Dialog, Empty, ErrorBox, Field, FormError, Input, MetaRow, Money, MoneyInput, PageHeader, Segmented, Select, Skeleton, Tabs, Textarea, useForm } from '../Components/ui.tsx';
import { CategoryPicker, OTHER, type CategoryNode } from '../Components/CategoryPicker.tsx';
import { PartyPicker, ProjectPicker } from '../Components/QuickCreate.tsx';
import { can, useMe } from '../main.tsx';
import { NAV_LABEL, NEED_STATUS_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { usePageData, useQueryState } from '../lib/page.ts';

export interface NeedRow {
  id: number; title: string; status: string; mode: string | null; quantity: string | null; estValueRials: number | null; builderPartyId: number; builderName: string;
  projectId: number | null; projectName: string | null; ownerUserId: number | null; ownerName: string | null; agreementId: number | null; agreementNumber: string | null;
  asked: number; current: number; unsent: number; waiting: number; liked: number; step: string; stepLabel: string;
}

const WAITING = new Set(['waiting_offers', 'waiting_builder', 'in_agreement', 'done', 'dropped']);

export function Needs(props: { status: string; mine: string }) {
  const me = useMe();
  const [status, setStatus] = useQueryState('status', props.status);
  const [mine, setMine] = useQueryState('mine', props.mine);
  const q = usePageData<NeedRow[]>();
  const [open, setOpen] = useState(useQuery('new') === '1');
  return (
    <div>
      <PageHeader title={NAV_LABEL.needs} actions={can(me, 'offers.write') ? <Button icon="add" onClick={() => setOpen(true)}>نیاز تازه</Button> : undefined} />
      <Tabs tabs={[{ key: 'open', label: 'باز' }, { key: 'closed', label: 'بسته' }]} active={status} onChange={setStatus} />
      <div className="mb-3"><Segmented label="کدام" active={mine === '1' ? '1' : ''} onChange={setMine} options={[{ key: '', label: 'همه' }, { key: '1', label: 'مال من' }]} /></div>
      {q.loading && !q.data && <Skeleton />}
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.data && (q.data.length === 0
        ? <Empty icon="needs" title={status === 'open' ? 'نیاز بازی نیست' : 'نیاز بسته‌ای نیست'} text={status === 'open' ? 'نیاز سازنده را از «درخواست‌های رسیده» یا با «نیاز تازه» ثبت کنید.' : undefined} />
        : <ul className="space-y-2">{q.data.map((n) => <NeedCard key={n.id} n={n} />)}</ul>)}
      <NewNeed open={open} onClose={() => setOpen(false)} onDone={(id) => { setOpen(false); navigate(`/needs/${id}`); }} />
    </div>
  );
}

function NeedCard(props: { n: NeedRow }) {
  const { n } = props;
  return (
    <li>
      <Link to={`/needs/${n.id}`} className="block rounded-card border border-line bg-surface p-3 shadow-sm hover:bg-sunken">
        <div className="flex items-start justify-between gap-2">
          <span className="font-medium">{n.title}</span>
          {n.status !== 'open' ? <Badge>{NEED_STATUS_LABEL[n.status] ?? n.status}</Badge> : <Badge tone={WAITING.has(n.step) ? 'neutral' : 'brand'}>{n.stepLabel}</Badge>}
        </div>
        <MetaRow className="mt-1" items={[
          { icon: 'builder', label: 'سازنده', text: n.builderName },
          !!n.projectName && { icon: 'projects', label: 'پروژه', text: n.projectName },
          n.current > 0 && { icon: 'prices', label: 'پیشنهاد', text: n.current.toLocaleString('fa-IR') },
          n.estValueRials != null && { icon: 'value', label: 'ارزش تقریبی', text: <Money rials={n.estValueRials} /> },
          !!n.ownerName && { icon: 'person', label: 'مسئول', text: n.ownerName },
        ]} />
      </Link>
    </li>
  );
}

/**
 * A new need: the builder, the item picked from the goods-and-services table (the title is made from it; «سایر» when it is not there),
 * how it may be paid (نقدی، تهاتری or both), and the amount in the item's unit; project, rough value and note are optional.
 */
export function NewNeed(props: { open: boolean; onClose: () => void; onDone: (id: number) => void; builderPartyId?: number; projectId?: number }) {
  const f = useForm({
    builderPartyId: props.builderPartyId ? String(props.builderPartyId) : '', projectId: props.projectId ? String(props.projectId) : '', categoryId: '', title: '', spec: '',
    modes: ['barter'] as string[], qty: '', unit: '', estValueRials: null as number | null, note: '',
  });
  const [node, setNode] = useState<CategoryNode | null>(null);
  const v = f.values;
  const isItem = !!node && node.parentId != null;
  const picked = v.categoryId !== '';
  const units = node?.units ?? [];
  const title = isItem ? `${node!.name}${v.spec.trim() ? ` ${v.spec.trim()}` : ''}` : v.title.trim();
  return (
    <Dialog open={props.open} onClose={props.onClose} title="نیاز تازه">
      <form className="space-y-3" onSubmit={f.submit(async (x, key) => {
        if (!x.categoryId) throw new ApiError('کالا یا خدمت را از فهرست انتخاب کنید؛ اگر نیست «سایر» را بزنید.', 422, { categoryId: 'کالا یا خدمت را از فهرست انتخاب کنید؛ اگر نیست «سایر» را بزنید.' });
        const r = await post<{ id: number }>('needs.create', {}, {
          builderPartyId: Number(x.builderPartyId) || undefined, projectId: Number(x.projectId) || null, categoryId: x.categoryId && x.categoryId !== OTHER ? Number(x.categoryId) : null,
          title: isItem ? '' : x.title, spec: isItem ? x.spec || null : null, modes: x.modes, qty: x.qty || null, unit: x.qty ? x.unit || units[0] || null : null,
          estValueRials: x.estValueRials, note: x.note || null,
        }, key);
        f.reset(); setNode(null); props.onDone(r.id);
      })}>
        {!props.builderPartyId && <Field label="سازنده" error={f.errors.builderPartyId}><PartyPicker id="nn-builder" active={props.open} roles={['builder']} value={v.builderPartyId} onChange={(x) => f.set('builderPartyId', x)} /></Field>}
        <Field label="چه می‌خواهد" error={f.errors.categoryId ?? f.errors.category}>
          <CategoryPicker id="nn-item" allowOther prompt="انتخاب از فهرست کالا و خدمات" value={v.categoryId}
            onChange={(id, n) => { setNode(n); f.set('categoryId', id); f.set('unit', n?.units[0] ?? ''); }} />
        </Field>
        {picked && (isItem
          ? <Field label="مشخصات (اختیاری)" hint={`عنوان: ${title}`} error={f.errors.spec}><Input id="nn-spec" value={v.spec} onChange={(x) => f.set('spec', x)} placeholder="مثلاً ۸ نفره، سایز ۱۶" /></Field>
          : <Field label="نام کالا یا خدمت" error={f.errors.title}><Input id="nn-title" value={v.title} onChange={(x) => f.set('title', x)} placeholder="مثلاً درب ضدحریق" /></Field>)}
        {!props.projectId && <Field label="پروژه (اختیاری)" error={f.errors.projectId}><ProjectPicker active={props.open} placeholder="بدون پروژه" value={v.projectId} onChange={(x) => f.set('projectId', x)} /></Field>}
        <Field label="پرداخت" hint="هر دو را بزنید اگر هر دو راه را می‌پذیرد." error={f.errors.modes ?? f.errors.mode}>
          <Chips id="nn-modes" min={1} value={v.modes} onChange={(x) => f.set('modes', x)} options={[{ value: 'cash', label: 'نقدی', icon: 'payCash' }, { value: 'barter', label: 'تهاتری', icon: 'payBarter' }]} />
        </Field>
        <Field label="مقدار (اختیاری)" error={f.errors.qty ?? f.errors.unit}>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1"><Input id="nn-qty" inputMode="decimal" value={v.qty} onChange={(x) => f.set('qty', x)} placeholder="عدد" /></div>
            {units.length > 0
              ? <div className="shrink-0"><Select id="nn-unit" label="واحد" value={v.unit || units[0]!} onChange={(x) => f.set('unit', x)} options={units.map((u) => ({ value: u, label: u }))} /></div>
              : <div className="w-32 shrink-0"><Input id="nn-unit" value={v.unit} onChange={(x) => f.set('unit', x)} placeholder="واحد" /></div>}
          </div>
        </Field>
        <Field label="ارزش تقریبی (اختیاری)" error={f.errors.estValueRials}><MoneyInput rials={v.estValueRials} onChange={(x) => f.set('estValueRials', x)} /></Field>
        <Field label="توضیح (اختیاری)" error={f.errors.note}><Textarea value={v.note} onChange={(x) => f.set('note', x)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" icon="selected" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}
