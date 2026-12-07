/**
 * The inspector's phone page: proofs waiting for my approval first, then visits due within a week; photos taken without signal
 * wait on the phone and go out by themselves when the connection returns.
 *
 * Rules: one tap to the camera, one tap to send; the waiting count is always visible; nothing is lost when offline.
 * Never: needs a laptop.
 */
import { useEffect, useState } from 'react';
import { get } from '../lib/api.ts';
import { flush, onQueueChange, queue } from '../lib/offline.ts';
import { Badge, Button, Empty, ErrorBox, PageHeader, Skeleton, useLoad, useToast } from '../Components/ui.tsx';
import { ObligationCard, type Obligation } from '../Components/Obligation.tsx';
import { can, useMe } from '../main.tsx';

export function Inspect() {
  const me = useMe();
  const toast = useToast();
  const q = useLoad(() => get<(Obligation & { canReview: boolean })[]>('obligations.mine'));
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
    toast({ tone: r.left ? 'bad' : 'ok', text: r.left ? `${r.left.toLocaleString('fa-IR')} مدرک هنوز مانده است.` : 'همه مدارک فرستاده شد.' });
  };
  const list = q.data ?? [];
  const toReview = list.filter((o) => o.canReview);
  const visits = list.filter((o) => !o.canReview);
  return (
    <div className="space-y-4">
      <PageHeader title="بازدید و تأیید" subtitle="مدارک منتظر تأیید شما، و تعهدهایی که تا یک هفته دیگر مهلتشان می‌رسد." />
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={online ? 'ok' : 'warn'}>{online ? 'وصل' : 'بدون اینترنت'}</Badge>
        {waiting > 0 && <><Badge tone="warn">{waiting.toLocaleString('fa-IR')} مدرک روی گوشی منتظر ارسال</Badge><Button variant="secondary" onClick={send}>الان بفرست</Button></>}
      </div>
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {q.loading && !q.data && <Skeleton />}
      {q.data && (
        <>
          <section>
            <h2 className="mb-2 font-semibold">منتظر تأیید ({toReview.length.toLocaleString('fa-IR')})</h2>
            {toReview.length === 0 ? <Empty title="مدرکی منتظر شما نیست" text="وقتی طرفی مدرک بفرستد، اینجا می‌آید." /> : (
              <ul className="space-y-2">{toReview.map((o) => <ObligationCard key={o.id} o={o} showCase myName={me.name} canSend={false} canReview canDispute={false} onChange={q.reload} />)}</ul>
            )}
          </section>
          <section>
            <h2 className="mb-2 font-semibold">بازدیدهای این هفته ({visits.length.toLocaleString('fa-IR')})</h2>
            {visits.length === 0 ? <Empty title="بازدید نزدیکی نیست" text="تعهدهایی که تا هفت روز دیگر مهلت دارند اینجا می‌آیند." /> : (
              <ul className="space-y-2">{visits.map((o) => <ObligationCard key={o.id} o={o} showCase myName={me.name} canSend={can(me, 'evidence.write')} canReview={false} canDispute={false} onChange={q.reload} />)}</ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
