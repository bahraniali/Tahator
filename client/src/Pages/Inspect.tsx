/**
 * The inspector's phone page: proofs waiting for my approval first, then visits due within a week; photos taken without signal
 * wait on the phone and go out by themselves when the connection returns.
 *
 * Rules: one tap to the camera, one tap to send; the waiting count is always visible; nothing is lost when offline.
 * Never: needs a laptop.
 */
import { useEffect, useState } from 'react';
import { flush, onQueueChange, queue } from '../lib/offline.ts';
import { Button, Empty, ErrorBox, PageHeader, Skeleton, StatusPill, useToast } from '../Components/ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { NAV_LABEL, STATUS_LABEL } from '../../../shared/glossary.ts';
import { ObligationCard, type Obligation } from '../Components/Obligation.tsx';
import { can, useMe } from '../main.tsx';
import { usePageData } from '../lib/page.ts';

export function Inspect() {
  const me = useMe();
  const toast = useToast();
  const q = usePageData<(Obligation & { canReview: boolean })[]>();
  const [waiting, setWaiting] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const count = () => { queue.all().then((x) => setWaiting(x.length)).catch(() => setWaiting(0)); };
    count();
    const off = onQueueChange(() => { count(); q.reload(); });
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => { off(); window.removeEventListener('online', on); window.removeEventListener('offline', on); };
  }, []);
  const send = async () => {
    const r = await flush();
    toast({ tone: r.left ? 'bad' : 'ok', text: r.left ? `${r.left.toLocaleString('fa-IR')} مدرک مانده` : 'همه فرستاده شد.' });
  };
  const list = q.data ?? [];
  const toReview = list.filter((o) => o.canReview);
  const visits = list.filter((o) => !o.canReview);
  return (
    <div className="space-y-4">
      <PageHeader title={NAV_LABEL.review} />
      <div className="flex flex-wrap items-center gap-2">
        {!online && <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2 text-xs font-medium text-warn"><Icon of="offline" size="badge" />بدون اینترنت</span>}
        {waiting > 0 && <><StatusPill status="queued" label={`${waiting.toLocaleString('fa-IR')} ${STATUS_LABEL.queued}`} /><Button variant="secondary" onClick={send}><Icon of="queued" />فرستادن</Button></>}
      </div>
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.loading && !q.data && <Skeleton />}
      {q.data && (
        <>
          <section>
            <h2 className="mb-2 flex items-center gap-1 font-semibold"><Icon of="waiting" />{STATUS_LABEL.waiting} ({toReview.length.toLocaleString('fa-IR')})</h2>
            {toReview.length === 0 ? <Empty icon="done" title="مدرکی نمانده" /> : (
              <ul className="space-y-2">{toReview.map((o) => <ObligationCard key={o.id} o={o} showCase myName={me.name} canSend={false} canReview canDispute={false} onChange={q.reload} />)}</ul>
            )}
          </section>
          <section>
            <h2 className="mb-2 flex items-center gap-1 font-semibold"><Icon of="due" />بازدید این هفته ({visits.length.toLocaleString('fa-IR')})</h2>
            {visits.length === 0 ? <Empty icon="due" title="بازدیدی نیست" /> : (
              <ul className="space-y-2">{visits.map((o) => <ObligationCard key={o.id} o={o} showCase myName={me.name} canSend={can(me, 'evidence.write')} canReview={false} canDispute={false} onChange={q.reload} />)}</ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
