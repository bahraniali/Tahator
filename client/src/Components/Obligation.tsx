/**
 * One obligation as a card, used on the case page, the inspector's page and the portal: what is owed, by whom, by when, its health,
 * the evidence sent, and — depending on who is looking — «send proof» (photo + note, works offline), «accept / reject», or «raise a dispute».
 *
 * Rules: the main button opens the camera at once (photo → «فرستادن»); evidence still on the phone shows on its own card as «منتظر اینترنت»;
 *        «تأیید» waits a few seconds for «برگرداندن» before it is sent; the time and place are attached automatically; a rejection needs a reason;
 * a paused (disputed) obligation shows why and offers nothing to do.
 * Never: lets the person who sent the proof accept it (the server refuses; the button is hidden).
 */
import { useEffect, useRef, useState } from 'react';
import { href, post } from '../lib/api.ts';
import { recordEvidence, locate, useQueuedEvidence } from '../lib/offline.ts';
import { Button, Field, Input, MetaRow, Money, StatusPill, Textarea, useToast, type StatusKey } from './ui.tsx';
import { Icon, type IconName } from '../lib/icons.tsx';
import { useMe } from '../main.tsx';
import { OBLIGATION_KIND_LABEL, STAFF_ROLE_LABEL, STATUS_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { showDay, showInstant } from '../../../shared/time.ts';

export interface Obligation {
  id: number; dealId: number; kind: string; title: string; dueDay: string; valueRials: number; retentionBp: number; approverRole: string; evidenceHint: string | null;
  state: string; paused: boolean; disputeId: number | null; obligorPartyId: number; obligorName: string; beneficiaryPartyId: number; beneficiaryName: string; health: 'green' | 'yellow' | 'red';
  evidence: { id: number; documentId: number | null; documentName: string | null; note: string | null; takenAt: string | null; lat: number | null; lng: number | null; createdAt: string; submittedBy: string }[];
  reviews: { decision: string; note: string | null; at: string; byName: string }[];
  receivedAt?: string | null; progress?: { pct: number; note: string | null; at: string } | null;
  caseId?: number; caseNumber?: string; caseTitle?: string;
}

/** How long «تأیید» waits for «برگرداندن» before it is sent. */
const UNDO_MS = 6000;

const KIND_ICON: Record<string, IconName> = {
  deliver_goods: 'kindGoods', perform_service: 'kindService', warranty: 'kindWarranty', progress: 'kindProgress', payment: 'kindPayment', transfer: 'kindTransfer', corrective: 'kindCorrective',
};

/** The one status a card shows: dispute first, then the state, and for work still open its health. */
function statusOf(o: Obligation): StatusKey {
  if (o.paused) return 'disputes';
  if (o.state === 'accepted') return 'done';
  if (o.state === 'submitted') return 'waiting';
  if (o.state === 'rejected') return 'rejected';
  return o.health === 'red' ? 'late' : o.health === 'yellow' ? 'nearDue' : 'onTrack';
}

export function ObligationCard(props: { o: Obligation; canSend: boolean; canReview: boolean; myName?: string; canDispute: boolean; onChange: () => void; showCase?: boolean; canReceive?: boolean; canReport?: boolean }) {
  const { o } = props;
  const toast = useToast();
  const [mode, setMode] = useState<'send' | 'reject' | 'dispute' | 'progress' | null>(null);
  const [pct, setPct] = useState('');
  const party = useMe().kind === 'party'; // a party objects («اعتراض دارم»); staff record a dispute
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const lastSender = o.evidence[0]?.submittedBy;
  const queued = useQueuedEvidence(o.id);
  const [pendingAccept, setPendingAccept] = useState(false);
  const acceptTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const done = o.state === 'accepted';

  const send = async () => {
    setBusy(true); setErr(null);
    try {
      if (!photo && !note.trim()) throw new Error('عکس بگیرید یا توضیح بنویسید.');
      if (photo && photo.size > 15 * 1024 * 1024) throw new Error('حجم عکس بیشتر از ۱۵ مگابایت است.');
      const where = await locate();
      const now = await recordEvidence({ clientKey: crypto.randomUUID(), obligationId: o.id, note: note.trim() || undefined, lat: where?.lat, lng: where?.lng, takenAt: new Date(photo?.lastModified ?? Date.now()).toISOString(), file: photo ?? undefined, fileName: photo?.name, mime: photo?.type });
      toast({ tone: 'ok', text: now ? 'مدرک فرستاده شد.' : `${STATUS_LABEL.queued}؛ خودکار می‌رود.` });
      setMode(null); setNote(''); setPhoto(null);
      props.onChange();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  /** «تأیید» is sent after UNDO_MS so it can be taken back (it releases shares and writes the ledger, which have no server undo);
   *  leaving the page sends it at once. */
  const accept = () => {
    setPendingAccept(true);
    const commit = () => { acceptTimer.current = null; window.removeEventListener('pagehide', commit); void review('accept'); };
    acceptTimer.current = setTimeout(commit, UNDO_MS);
    window.addEventListener('pagehide', commit, { once: true });
    toast({ tone: 'ok', text: 'تأیید شد.', undo: () => { if (acceptTimer.current) clearTimeout(acceptTimer.current); acceptTimer.current = null; window.removeEventListener('pagehide', commit); setPendingAccept(false); } });
  };
  useEffect(() => () => { if (acceptTimer.current) { clearTimeout(acceptTimer.current); void post('obligations.review', { id: o.id }, { decision: 'accept' }).catch(() => {}); } }, []);

  const review = async (decision: 'accept' | 'reject') => {
    setBusy(true); setErr(null);
    try { await post('obligations.review', { id: o.id }, { decision, note: note.trim() || undefined }); if (decision === 'reject') toast({ tone: 'ok', text: 'رد شد؛ به طرف خبر رسید.' }); setMode(null); setNote(''); props.onChange(); }
    catch (e) { setErr((e as Error).message); setPendingAccept(false); } finally { setBusy(false); }
  };
  const dispute = async () => {
    setBusy(true); setErr(null);
    try { await post('disputes.open', { id: o.id }, { summary: note }); toast({ tone: 'ok', text: party ? 'اعتراض شما ثبت شد؛ کارشناس پیگیری می‌کند.' : 'اختلاف ثبت شد؛ اخطار رفت.' }); setMode(null); setNote(''); props.onChange(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <li className="rounded-card border border-line bg-surface p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {props.showCase && o.caseNumber && <p className="truncate text-xs text-muted"><bdi>{o.caseNumber}</bdi> · {o.caseTitle}</p>}
          <p className="font-medium">{o.title}</p>
        </div>
        <StatusPill status={queued.length ? 'queued' : pendingAccept ? 'done' : statusOf(o)} />
      </div>
      <MetaRow className="mt-1" items={[
        { icon: KIND_ICON[o.kind] ?? 'open', text: OBLIGATION_KIND_LABEL[o.kind] },
        { icon: 'parties', label: 'از ← به', text: <>{o.obligorName} ← {o.beneficiaryName}</> },
        { icon: 'due', label: 'مهلت', text: showDay(o.dueDay) },
        { icon: 'approver', label: 'تأیید با', text: STAFF_ROLE_LABEL[o.approverRole] },
      ]} />
      {o.valueRials > 0 && (
        <p className="num-tab mt-1 text-end text-sm font-semibold"><Money rials={o.valueRials} />{o.retentionBp > 0 && <span className="ms-1 text-xs font-normal text-muted">· {(o.retentionBp / 100).toLocaleString('fa-IR')}٪ حسن انجام کار</span>}</p>
      )}
      {o.progress && !done && (
        <div className="mt-2" aria-label="پیشرفت">
          <div className="flex justify-between text-xs text-muted"><span>پیشرفت {o.progress.pct.toLocaleString('fa-IR')}٪{o.progress.note ? ` — ${o.progress.note}` : ''}</span><span>{showInstant(o.progress.at)}</span></div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-sunken"><div className="h-full bg-brand" style={{ width: `${o.progress.pct}%` }} /></div>
        </div>
      )}
      {o.receivedAt && <p className="mt-1 flex items-center gap-1 text-xs text-ok"><Icon of="done" size="badge" />گیرنده دریافت را تأیید کرد · {showInstant(o.receivedAt)}</p>}
      {queued.length > 0 && <p className="mt-1 flex items-center gap-1 text-xs text-warn"><Icon of="queued" size="badge" /> {queued.length.toLocaleString('fa-IR')} مدرک روی گوشی</p>}
      {o.evidenceHint && !done && <p className="mt-1 flex items-center gap-1 text-xs text-muted"><Icon of="camera" size="badge" />{o.evidenceHint}</p>}
      {o.reviews[0]?.decision === 'reject' && o.state === 'rejected' && <p className="mt-2 flex items-start gap-1 rounded-ctl bg-bad-soft p-2 text-sm text-bad"><Icon of="rejected" size="badge" />{o.reviews[0].note}</p>}
      {o.evidence.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-brand">مدارک ({o.evidence.length.toLocaleString('fa-IR')})</summary>
          <ul className="mt-1 space-y-1">
            {o.evidence.map((e) => (
              <li key={e.id} className="text-xs">
                {showInstant(e.createdAt)} — {e.submittedBy}{e.note ? ` — ${e.note}` : ''}
                {e.documentId && <> — <a className="text-brand underline" href={href('documents.download', { id: e.documentId })} target="_blank" rel="noopener">{e.documentName ?? 'فایل'}</a></>}
                {e.lat != null && <span className="inline-flex items-center gap-0.5 text-muted"> — <Icon of="place" size="badge" />موقعیت</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {!o.paused && !done && (
        <div className="mt-2 flex flex-wrap gap-2">
          {props.canSend && queued.length === 0 && <>
            <Button variant={o.state === 'submitted' ? 'secondary' : 'primary'} onClick={() => fileRef.current?.click()}><Icon of="camera" /> {o.state === 'rejected' ? 'فرستادن دوباره' : 'فرستادن مدرک'}</Button>
            {mode !== 'send' && <Button variant="ghost" onClick={() => setMode('send')}>بدون عکس</Button>}
          </>}
          {props.canReview && o.state === 'submitted' && lastSender !== props.myName && <>
            <Button busy={busy} disabled={pendingAccept} onClick={accept}>تأیید</Button>
            <Button variant="secondary" onClick={() => setMode('reject')}>رد</Button>
          </>}
          {props.canReport && mode !== 'progress' && <Button variant="ghost" onClick={() => setMode('progress')}>گزارش پیشرفت</Button>}
          {props.canDispute && <Button variant="ghost" onClick={() => setMode('dispute')}>{party ? 'اعتراض دارم' : 'ثبت اختلاف'}</Button>}
        </div>
      )}
      {props.canReceive && !o.receivedAt && !o.paused && (
        <Button className="mt-2" variant={done || o.state === 'submitted' ? 'primary' : 'secondary'} busy={busy} onClick={async () => {
          setBusy(true); setErr(null);
          try { await post('obligations.received', { id: o.id }, {}); toast({ tone: 'ok', text: 'ثبت شد؛ طرف مقابل و کارشناس پرونده خبردار شدند.' }); props.onChange(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
        }}><Icon of="done" />{party ? 'دریافت شد' : 'گیرنده دریافت کرد'}</Button>
      )}
      {mode === 'progress' && (
        <div className="mt-2 space-y-2 rounded-ctl bg-sunken p-2">
          <Field label="چند درصد انجام شده؟"><Input value={pct} onChange={setPct} inputMode="numeric" dir="ltr" /></Field>
          <Field label="توضیح (اختیاری)"><Input value={note} onChange={setNote} /></Field>
          <div className="flex gap-2"><Button busy={busy} onClick={async () => {
            setBusy(true); setErr(null);
            const n = Number(pct.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))));
            try { await post('obligations.progress', { id: o.id }, { pct: n, note: note || undefined }); setMode(null); setPct(''); setNote(''); props.onChange(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
          }}>ثبت گزارش</Button><Button variant="secondary" onClick={() => setMode(null)}>{UI_LABEL.close}</Button></div>
        </div>
      )}
      {props.canSend && <input ref={fileRef} type="file" accept="image/*,application/pdf" capture="environment" className="hidden"
        onChange={(e: { target: HTMLInputElement }) => { const f = e.target.files?.[0] ?? null; if (f) { setPhoto(f); setMode('send'); } e.target.value = ''; }} />}
      {mode === 'send' && (
        <div className="mt-2 space-y-2 rounded-ctl bg-sunken p-2">
          <Button variant="secondary" onClick={() => fileRef.current?.click()}><Icon of="camera" /> {photo ? photo.name : 'گرفتن عکس'}</Button>
          <Field label="توضیح (اختیاری)"><Input value={note} onChange={setNote} /></Field>
          <div className="flex gap-2"><Button busy={busy} onClick={send}>فرستادن</Button><Button variant="secondary" onClick={() => setMode(null)}>{UI_LABEL.close}</Button></div>
        </div>
      )}
      {(mode === 'reject' || mode === 'dispute') && (
        <div className="mt-2 space-y-2 rounded-ctl bg-sunken p-2">
          <Field label={mode === 'reject' ? 'چه کم است؟' : party ? 'اعتراض شما چیست؟' : 'شرح اختلاف'}><Textarea value={note} onChange={setNote} /></Field>
          <div className="flex gap-2"><Button busy={busy} variant={mode === 'dispute' ? 'danger' : 'primary'} onClick={() => (mode === 'reject' ? review('reject') : dispute())}>{mode === 'reject' ? 'ثبت رد' : party ? 'فرستادن اعتراض' : 'ثبت اختلاف'}</Button><Button variant="secondary" onClick={() => setMode(null)}>{UI_LABEL.close}</Button></div>
        </div>
      )}
      {err && <p className="mt-2 text-sm text-bad" role="alert">{err}</p>}
    </li>
  );
}
