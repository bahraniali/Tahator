/**
 * «درخواست‌ها» → «تازه»: requests waiting for review (from the portal, or filed by someone who does not work on needs), each with its
 * items; one tap accepts it (its items open as needs and run their own way), or it is dropped with a reason. Closed ones under «بسته».
 * Matching suggestions per request (decision 0037). Requests and needs are one place since decision 0043.
 *
 * Rules: urgent first; each request shows its source, kind and items; accepting or dropping moves it off this list.
 * Never: accepts one request twice (the server refuses; the button turns busy at once).
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Link, navigate } from '../lib/router.tsx';
import { Badge, Button, Dialog, Empty, ErrorBox, MetaRow, Money, PageHeader, Skeleton, useLoad, useToast } from '../Components/ui.tsx';
import { InlineReason } from '../Components/InlineReason.tsx';
import { can, useMe } from '../main.tsx';
import { DIRECTION_LABEL, NAV_LABEL, NEED_MODE_LABEL, NEED_STATUS_LABEL, UI_LABEL, URGENCY_LABEL } from '../../../shared/glossary.ts';
import { showInstant } from '../../../shared/time.ts';
import { usePageData } from '../lib/page.ts';
import { RequestTabs } from './Needs.tsx';

interface ReqItem { id: number; title: string; quantity: string | null; status: string }
interface Req {
  id: number; partyId: number; partyName: string; direction: string; mode: string | null; category: string | null; title: string; description: string | null; estValueRials: number | null;
  region: string | null; urgency: string; source: string; status: string; closedNote: string | null; projectName: string | null; createdAt: string; items: ReqItem[];
}
interface Match { requestId: number | null; offeringId: number | null; partyId: number; partyName: string; title: string; score: number; why: string[] }

export function Requests(props: { status: string }) {
  const me = useMe();
  const q = usePageData<Req[]>();
  const [matchFor, setMatchFor] = useState<Req | null>(null);
  const closed = props.status === 'closed';
  return (
    <div>
      <PageHeader title={NAV_LABEL.requests}
        actions={can(me, 'requests.write') ? <Link to="/requests/new" className="press flex min-h-11 items-center gap-1 rounded-ctl bg-brand px-4 font-bold text-on-brand">+ درخواست تازه</Link> : undefined} />
      <RequestTabs active={closed ? 'closed' : 'new'} />
      {q.loading && !q.data && <Skeleton />}
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.data && (q.data.length === 0
        ? <Empty icon="requests" title={closed ? 'درخواست بسته‌ای نیست' : 'درخواست تازه‌ای منتظر بررسی نیست'} text={closed ? undefined : 'درخواست‌های درگاه اینجا می‌آیند تا بررسی شوند.'} action={closed || !can(me, 'requests.write') ? undefined : <Button icon="add" onClick={() => navigate('/requests/new')}>درخواست تازه</Button>} />
        : <ul className="space-y-2">{q.data.map((r) => <RequestCard key={r.id} r={r} open={!closed} onMatch={() => setMatchFor(r)} onDone={q.reload} />)}</ul>)}
      {closed
        ? <p className="mt-3 text-sm"><Link to="/needs?status=closed" className="text-brand underline">اقلام بسته</Link></p>
        : <p className="mt-3 text-sm"><Link to="/requests?status=closed" className="text-brand underline">درخواست‌های بسته و کنارگذاشته</Link></p>}
      <MatchesDialog r={matchFor} onClose={() => setMatchFor(null)} />
    </div>
  );
}

function RequestCard(props: { r: Req; open: boolean; onMatch: () => void; onDone: () => void }) {
  const { r } = props;
  const me = useMe();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const take = async () => {
    setBusy(true); setErr(null);
    try {
      const x = await post<{ needId: number | null }>('requests.take', { id: r.id }, {});
      if (x.needId) navigate(r.items.length > 1 ? '/needs' : `/needs/${x.needId}`);
      else { toast({ tone: 'ok', text: r.direction === 'offer' ? 'به حوزهٔ کار تأمین‌کننده افزوده شد.' : 'دیده شد.' }); props.onDone(); }
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const drop = async (reason: string) => {
    setBusy(true); setErr(null);
    try { await post('requests.drop', { id: r.id }, { reason }); toast({ tone: 'ok', text: 'درخواست کنار رفت.' }); props.onDone(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <li className="rounded-card border border-line bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-bold">{r.title}</p>
          <p className="text-sm text-muted">{r.partyName} · {DIRECTION_LABEL[r.direction] ?? r.direction}{r.mode ? ` · ${NEED_MODE_LABEL[r.mode]}` : ''}</p>
        </div>
        <div className="flex gap-1">
          {r.urgency !== 'normal' && <Badge tone={r.urgency === 'urgent' ? 'bad' : 'warn'}>{URGENCY_LABEL[r.urgency]}</Badge>}
          {r.source === 'portal' && <Badge>از درگاه</Badge>}
        </div>
      </div>
      {r.items.length > 0 && (
        <ul className="mt-2 divide-y divide-line rounded-ctl bg-sunken px-3 text-sm" aria-label="اقلام">
          {r.items.map((i) => (
            <li key={i.id} className="flex min-h-10 items-center justify-between gap-2">
              {i.status === 'new' ? <span>{i.title}</span> : <Link to={`/needs/${i.id}`} className="text-brand underline">{i.title}</Link>}
              <span className="text-muted">{i.quantity ?? ''}{i.status !== 'new' && i.status !== 'open' ? ` · ${NEED_STATUS_LABEL[i.status] ?? i.status}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
      {r.description && <p className="mt-2 text-sm">{r.description}</p>}
      <MetaRow className="mt-1" items={[
        !!r.projectName && { icon: 'projects', label: 'پروژه', text: r.projectName },
        !r.items.length && !!r.category && { icon: 'category', label: 'دسته', text: r.category },
        !!r.region && { icon: 'place', label: 'منطقه', text: r.region },
        r.estValueRials != null && { icon: 'value', label: 'ارزش تقریبی', text: <Money rials={r.estValueRials} /> },
        { icon: 'when', text: showInstant(r.createdAt) },
      ]} />
      {r.closedNote && <p className="mt-1 text-sm text-muted">{r.closedNote}</p>}
      {err && <p role="alert" className="mt-2 text-sm text-bad">{err}</p>}
      {props.open && !dropping && (
        <div className="mt-2 flex flex-wrap gap-2">
          {can(me, 'offers.write') && <Button busy={busy} icon="selected" onClick={take}>{r.direction === 'need' ? (r.items.length > 1 ? `پذیرفتن ${r.items.length.toLocaleString('fa-IR')} قلم` : 'پذیرفتن') : r.direction === 'offer' ? 'افزودن به حوزهٔ کار' : 'دیده شد'}</Button>}
          {can(me, 'offers.write') && <Button variant="secondary" onClick={() => setDropping(true)}>کنار گذاشتن</Button>}
          <Button variant="ghost" onClick={props.onMatch}>طرف مناسب</Button>
        </div>
      )}
      {dropping && <InlineReason label="چرا کنار می‌رود؟" busy={busy} onCancel={() => setDropping(false)} onSubmit={drop} />}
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
