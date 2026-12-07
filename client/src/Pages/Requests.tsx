/**
 * New requests (from staff or the portal): who wants what, how urgent, and one tap to open a case; matching suggestions per request.
 *
 * Rules: urgent first; each request shows its source; opening a case moves it off this list.
 * Never: opens two cases for one request (the server refuses; the button turns busy at once).
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { navigate, useQuery } from '../lib/router.tsx';
import { Badge, Button, Dialog, Empty, ErrorBox, Field, FormError, Input, MetaRow, Money, MoneyInput, PageHeader, Select, Skeleton, Tabs, Textarea, useForm, useLoad } from '../Components/ui.tsx';
import { CategoryPicker } from '../Components/CategoryPicker.tsx';
import { can, useMe } from '../main.tsx';
import { DIRECTION_LABEL, NAV_LABEL, REQUEST_STATUS_LABEL, UI_LABEL, URGENCY_LABEL } from '../../../shared/glossary.ts';
import { showInstant } from '../../../shared/time.ts';
import { usePageData, useQueryState } from '../lib/page.ts';

interface Req { id: number; partyId: number; partyName: string; direction: string; category: string; title: string; description: string | null; estValueRials: number | null; region: string | null; urgency: string; source: string; caseId: number | null; createdAt: string }
interface Match { requestId: number | null; offeringId: number | null; partyId: number; partyName: string; title: string; score: number; why: string[] }

export function Requests(props: { status: string }) {
  const me = useMe();
  const [status, setStatus] = useQueryState('status', props.status);
  const q = usePageData<Req[]>();
  const [open, setOpen] = useState(useQuery('new') === '1');
  const [matchFor, setMatchFor] = useState<Req | null>(null);
  return (
    <div>
      <PageHeader title={NAV_LABEL.requests}
        actions={can(me, 'requests.write') ? <Button onClick={() => setOpen(true)}>درخواست تازه</Button> : undefined} />
      <Tabs tabs={[{ key: 'new', label: REQUEST_STATUS_LABEL.new! }, { key: 'in_case', label: REQUEST_STATUS_LABEL.in_case! }]} active={status} onChange={setStatus} />
      {q.loading && !q.data && <Skeleton />}
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.data && (q.data.length === 0 ? <Empty icon="requests" title="درخواستی نیست" /> : (
        <ul className="space-y-2">
          {q.data.map((r) => <RequestCard key={r.id} r={r} onMatch={() => setMatchFor(r)} />)}
        </ul>
      ))}
      <NewRequest open={open} onClose={() => setOpen(false)} onDone={() => { setOpen(false); q.reload(); }} />
      <MatchesDialog r={matchFor} onClose={() => setMatchFor(null)} />
    </div>
  );
}

function RequestCard(props: { r: Req; onMatch: () => void }) {
  const { r } = props;
  const me = useMe();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const openCase = async () => {
    setBusy(true); setErr(null);
    try { const x = await post<{ id: number }>('requests.openCase', { id: r.id }, {}); navigate(`/cases/${x.id}`); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <li className="rounded-card border border-line bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{r.title}</p>
          <p className="text-sm text-muted">{r.partyName} · {DIRECTION_LABEL[r.direction]}</p>
        </div>
        <div className="flex gap-1">
          {r.urgency !== 'normal' && <Badge tone={r.urgency === 'urgent' ? 'bad' : 'warn'}>{URGENCY_LABEL[r.urgency]}</Badge>}
          {r.source === 'portal' && <Badge>از درگاه</Badge>}
        </div>
      </div>
      {r.description && <p className="mt-2 text-sm">{r.description}</p>}
      <MetaRow className="mt-1" items={[
        { icon: 'category', label: 'دسته', text: r.category },
        !!r.region && { icon: 'place', label: 'منطقه', text: r.region },
        r.estValueRials != null && { icon: 'value', label: 'ارزش تقریبی', text: <Money rials={r.estValueRials} /> },
        { icon: 'when', text: showInstant(r.createdAt) },
      ]} />
      {err && <p className="mt-2 text-sm text-bad">{err}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {r.caseId ? <Button variant="secondary" onClick={() => navigate(`/cases/${r.caseId}`)}>پرونده</Button>
          : can(me, 'cases.write') && <Button busy={busy} onClick={openCase}>باز کردن پرونده</Button>}
        {r.direction !== 'purchase' && <Button variant="ghost" onClick={props.onMatch}>طرف مناسب</Button>}
      </div>
    </li>
  );
}

function MatchesDialog(props: { r: Req | null; onClose: () => void }) {
  const q = useLoad(() => (props.r ? get<Match[]>('requests.matches', { id: props.r.id }) : Promise.resolve([] as Match[])), [props.r?.id]);
  return (
    <Dialog open={!!props.r} onClose={props.onClose} title="طرف مناسب">
      {q.loading && <Skeleton lines={2} />}
      {q.error && <ErrorBox message={q.error} />}
      {q.data && (q.data.length === 0 ? <Empty icon="parties" title="موردی پیدا نشد" /> : (
        <ul className="max-h-[50dvh] space-y-2 overflow-y-auto">
          {q.data.map((m, i) => (
            <li key={i} className="rounded-ctl border border-line p-2 text-sm">
              <div className="flex justify-between gap-2"><span className="font-medium">{m.partyName}</span><Badge tone="brand">امتیاز {m.score.toLocaleString('fa-IR')}</Badge></div>
              <p>{m.title}</p>
              <p className="text-xs text-muted">{m.why.join('، ')}</p>
            </li>
          ))}
        </ul>
      ))}
      <Button variant="secondary" className="mt-3" onClick={props.onClose}>{UI_LABEL.close}</Button>
    </Dialog>
  );
}

function NewRequest(props: { open: boolean; onClose: () => void; onDone: () => void }) {
  const parties = useLoad(() => (props.open ? get<{ id: number; name: string; isPlatform: boolean }[]>('parties.list') : Promise.resolve([])), [props.open]);
  const f = useForm({ partyId: '', direction: 'offer', categoryId: '', title: '', description: '', estValueRials: null as number | null, region: '', urgency: 'normal' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="درخواست تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('requests.create', {}, { ...v, partyId: Number(v.partyId), categoryId: Number(v.categoryId) || undefined, estValueRials: v.estValueRials ?? undefined }, key); f.reset(); props.onDone(); })}>
        <Field label="از طرف" error={f.errors.partyId}><Select value={f.values.partyId} onChange={(v) => f.set('partyId', v)} placeholder={UI_LABEL.choose} options={(parties.data ?? []).filter((p) => !p.isPlatform).map((p) => ({ value: String(p.id), label: p.name }))} /></Field>
        <Field label="نوع" error={f.errors.direction}><Select value={f.values.direction} onChange={(v) => f.set('direction', v)} options={Object.entries(DIRECTION_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="دسته" error={f.errors.category}><CategoryPicker value={f.values.categoryId} onChange={(id) => f.set('categoryId', id)} /></Field>
        <Field label="عنوان" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} /></Field>
        <Field label="توضیح"><Textarea value={f.values.description} onChange={(v) => f.set('description', v)} /></Field>
        <Field label="ارزش تقریبی" error={f.errors.estValueRials}><MoneyInput rials={f.values.estValueRials} onChange={(v) => f.set('estValueRials', v)} /></Field>
        <Field label="شهر یا منطقه"><Input value={f.values.region} onChange={(v) => f.set('region', v)} /></Field>
        <Field label="فوریت"><Select value={f.values.urgency} onChange={(v) => f.set('urgency', v)} options={Object.entries(URGENCY_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

