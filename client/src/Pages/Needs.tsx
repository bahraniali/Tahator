/**
 * «نیازها»: every open need of every builder, each with the one next step it waits for; a new need in one short form (decision 0037).
 *
 * Rules: the step label comes from the server (needStep); «مال من» shows the needs whose owner I am; the list is the place to start the day after «کارهای من».
 * Never: decides a need's step here; shows a closed need as open.
 */
import { useState } from 'react';
import { post } from '../lib/api.ts';
import { Link, navigate, useQuery } from '../lib/router.tsx';
import { Badge, Button, Dialog, Empty, ErrorBox, Field, FormError, Input, MetaRow, Money, MoneyInput, PageHeader, Segmented, Select, Skeleton, Tabs, Textarea, useForm } from '../Components/ui.tsx';
import { CategoryPicker } from '../Components/CategoryPicker.tsx';
import { PartyPicker, ProjectPicker } from '../Components/QuickCreate.tsx';
import { can, useMe } from '../main.tsx';
import { NAV_LABEL, NEED_MODE_LABEL, NEED_STATUS_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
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
      <PageHeader title={NAV_LABEL.needs} actions={can(me, 'offers.write') ? <Button onClick={() => setOpen(true)}>نیاز تازه</Button> : undefined} />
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

/** A new need: the builder, what it needs, and optionally the project, category, quantity and a rough value. */
export function NewNeed(props: { open: boolean; onClose: () => void; onDone: (id: number) => void; builderPartyId?: number; projectId?: number }) {
  const f = useForm({ builderPartyId: props.builderPartyId ? String(props.builderPartyId) : '', projectId: props.projectId ? String(props.projectId) : '', title: '', categoryId: '', mode: 'barter', quantity: '', estValueRials: null as number | null, note: '' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="نیاز تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        const r = await post<{ id: number }>('needs.create', {}, {
          builderPartyId: Number(v.builderPartyId) || undefined, projectId: Number(v.projectId) || null, title: v.title, categoryId: Number(v.categoryId) || null,
          mode: v.mode, quantity: v.quantity || null, estValueRials: v.estValueRials, note: v.note || null,
        }, key);
        f.reset(); props.onDone(r.id);
      })}>
        {!props.builderPartyId && <Field label="سازنده" error={f.errors.builderPartyId}><PartyPicker id="nn-builder" active={props.open} roles={['builder']} value={f.values.builderPartyId} onChange={(v) => f.set('builderPartyId', v)} /></Field>}
        <Field label="چه می‌خواهد" error={f.errors.title}><Input id="nn-title" value={f.values.title} onChange={(v) => f.set('title', v)} placeholder="مثلاً آسانسور ۸ نفره" /></Field>
        <Field label="دسته (اختیاری)" error={f.errors.categoryId}><CategoryPicker value={f.values.categoryId} onChange={(id) => f.set('categoryId', id)} /></Field>
        {!props.projectId && <Field label="پروژه (اختیاری)" error={f.errors.projectId}><ProjectPicker active={props.open} placeholder="بدون پروژه" value={f.values.projectId} onChange={(v) => f.set('projectId', v)} /></Field>}
        <Field label="پرداخت" error={f.errors.mode}><Select value={f.values.mode} onChange={(v) => f.set('mode', v)} options={Object.entries(NEED_MODE_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="مقدار (اختیاری)" error={f.errors.quantity}><Input value={f.values.quantity} onChange={(v) => f.set('quantity', v)} /></Field>
        <Field label="ارزش تقریبی (اختیاری)" error={f.errors.estValueRials}><MoneyInput rials={f.values.estValueRials} onChange={(v) => f.set('estValueRials', v)} /></Field>
        <Field label="توضیح (اختیاری)" error={f.errors.note}><Textarea value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}
