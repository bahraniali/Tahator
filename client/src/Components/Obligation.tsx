/**
 * One obligation as a card, used on the case page, the inspector's page and the portal: what is owed, by whom, by when, its health,
 * the evidence sent, and — depending on who is looking — «send proof» (photo + note, works offline), «accept / reject», or «raise a dispute».
 *
 * Rules: the photo button opens the camera on a phone; the time and place are attached automatically; a rejection needs a reason;
 * a paused (disputed) obligation shows why and offers nothing to do.
 * Never: lets the person who sent the proof accept it (the server refuses; the button is hidden).
 */
import { useRef, useState } from 'react';
import { href, post } from '../lib/api.ts';
import { recordEvidence, locate } from '../lib/offline.ts';
import { Badge, Button, Field, Input, Money, Textarea, useToast } from './ui.tsx';
import { HEALTH_LABEL, OBLIGATION_KIND_LABEL, OBLIGATION_STATE_LABEL, STAFF_ROLE_LABEL } from '../../../shared/glossary.ts';
import { showDay, showInstant } from '../../../shared/time.ts';

export interface Obligation {
  id: number; dealId: number; kind: string; title: string; dueDay: string; valueRials: number; retentionBp: number; approverRole: string; evidenceHint: string | null;
  state: string; paused: boolean; disputeId: number | null; obligorPartyId: number; obligorName: string; beneficiaryPartyId: number; beneficiaryName: string; health: 'green' | 'yellow' | 'red';
  evidence: { id: number; documentId: number | null; documentName: string | null; note: string | null; takenAt: string | null; lat: number | null; lng: number | null; createdAt: string; submittedBy: string }[];
  reviews: { decision: string; note: string | null; at: string; byName: string }[];
  caseId?: number; caseNumber?: string; caseTitle?: string;
}

const TONE = { green: 'ok', yellow: 'warn', red: 'bad' } as const;

export function ObligationCard(props: { o: Obligation; canSend: boolean; canReview: boolean; myName?: string; canDispute: boolean; onChange: () => void; showCase?: boolean }) {
  const { o } = props;
  const toast = useToast();
  const [mode, setMode] = useState<'send' | 'reject' | 'dispute' | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const lastSender = o.evidence[0]?.submittedBy;
  const done = o.state === 'accepted';

  const send = async () => {
    setBusy(true); setErr(null);
    try {
      if (!photo && !note.trim()) throw new Error('عکس بگیرید یا توضیح بنویسید.');
      if (photo && photo.size > 15 * 1024 * 1024) throw new Error('حجم عکس بیشتر از ۱۵ مگابایت است.');
      const where = await locate();
      const now = await recordEvidence({ clientKey: crypto.randomUUID(), obligationId: o.id, note: note.trim() || undefined, lat: where?.lat, lng: where?.lng, takenAt: new Date(photo?.lastModified ?? Date.now()).toISOString(), file: photo ?? undefined, fileName: photo?.name, mime: photo?.type });
      toast({ tone: 'ok', text: now ? 'مدرک فرستاده شد و منتظر تأیید است.' : 'اینترنت نیست؛ مدرک روی گوشی ماند و با وصل شدن خودکار فرستاده می‌شود.' });
      setMode(null); setNote(''); setPhoto(null);
      props.onChange();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const review = async (decision: 'accept' | 'reject') => {
    setBusy(true); setErr(null);
    try { await post('obligations.review', { id: o.id }, { decision, note: note.trim() || undefined }); toast({ tone: 'ok', text: decision === 'accept' ? 'تأیید شد.' : 'رد شد و به طرف خبر داده شد.' }); setMode(null); setNote(''); props.onChange(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const dispute = async () => {
    setBusy(true); setErr(null);
    try { await post('disputes.open', { id: o.id }, { summary: note }); toast({ tone: 'ok', text: 'اختلاف ثبت شد و اخطار رسمی فرستاده شد.' }); setMode(null); setNote(''); props.onChange(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <li className="rounded-card border border-line bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          {props.showCase && o.caseNumber && <p className="text-xs text-muted">{o.caseNumber} — {o.caseTitle}</p>}
          <p className="font-medium">{o.title}</p>
          <p className="text-xs text-muted">{OBLIGATION_KIND_LABEL[o.kind]}، {o.obligorName} ← به {o.beneficiaryName}، مهلت {showDay(o.dueDay)}، تأیید با {STAFF_ROLE_LABEL[o.approverRole]}</p>
          {o.valueRials > 0 && <p className="text-sm"><Money rials={o.valueRials} />{o.retentionBp > 0 && <span className="text-xs text-muted">، {(o.retentionBp / 100).toLocaleString('fa-IR')}٪ حسن انجام کار</span>}</p>}
        </div>
        <div className="flex flex-wrap gap-1">
          {o.paused ? <Badge tone="bad">در اختلاف</Badge> : <Badge tone={TONE[o.health]}>{done ? 'انجام شد' : HEALTH_LABEL[o.health]}</Badge>}
          <Badge>{OBLIGATION_STATE_LABEL[o.state]}</Badge>
        </div>
      </div>
      {o.evidenceHint && !done && <p className="mt-1 text-xs text-muted">مدرک لازم: {o.evidenceHint}</p>}
      {o.reviews[0]?.decision === 'reject' && o.state === 'rejected' && <p className="mt-2 rounded-lg bg-bad-soft p-2 text-sm text-bad">دلیل رد: {o.reviews[0].note}</p>}
      {o.evidence.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-brand">مدارک ({o.evidence.length.toLocaleString('fa-IR')})</summary>
          <ul className="mt-1 space-y-1">
            {o.evidence.map((e) => (
              <li key={e.id} className="text-xs">
                {showInstant(e.createdAt)} — {e.submittedBy}{e.note ? ` — ${e.note}` : ''}
                {e.documentId && <> — <a className="text-brand underline" href={href('documents.download', { id: e.documentId })} target="_blank" rel="noopener">{e.documentName ?? 'فایل'}</a></>}
                {e.lat != null && <span className="text-muted"> — موقعیت ثبت شد</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {!o.paused && !done && (
        <div className="mt-2 flex flex-wrap gap-2">
          {props.canSend && <Button variant={o.state === 'submitted' ? 'secondary' : 'primary'} onClick={() => setMode(mode === 'send' ? null : 'send')}>{o.state === 'rejected' ? 'فرستادن دوباره' : 'فرستادن مدرک'}</Button>}
          {props.canReview && o.state === 'submitted' && lastSender !== props.myName && <>
            <Button busy={busy} onClick={() => review('accept')}>تأیید</Button>
            <Button variant="secondary" onClick={() => setMode('reject')}>رد با دلیل</Button>
          </>}
          {props.canDispute && <Button variant="ghost" onClick={() => setMode('dispute')}>اعتراض و ثبت اختلاف</Button>}
        </div>
      )}
      {mode === 'send' && (
        <div className="mt-2 space-y-2 rounded-lg bg-sunken p-2">
          <input ref={fileRef} type="file" accept="image/*,application/pdf" capture="environment" className="hidden" onChange={(e: { target: HTMLInputElement }) => setPhoto(e.target.files?.[0] ?? null)} />
          <Button variant="secondary" onClick={() => fileRef.current?.click()}>{photo ? `عکس: ${photo.name}` : 'گرفتن عکس یا انتخاب فایل'}</Button>
          <Field label="توضیح (اختیاری)"><Input value={note} onChange={setNote} /></Field>
          <div className="flex gap-2"><Button busy={busy} onClick={send}>فرستادن</Button><Button variant="secondary" onClick={() => setMode(null)}>بستن</Button></div>
        </div>
      )}
      {(mode === 'reject' || mode === 'dispute') && (
        <div className="mt-2 space-y-2 rounded-lg bg-sunken p-2">
          <Field label={mode === 'reject' ? 'چه چیزی کم است تا طرف اصلاح کند؟' : 'شرح اختلاف'}><Textarea value={note} onChange={setNote} /></Field>
          <div className="flex gap-2"><Button busy={busy} variant={mode === 'dispute' ? 'danger' : 'primary'} onClick={() => (mode === 'reject' ? review('reject') : dispute())}>{mode === 'reject' ? 'ثبت رد' : 'ثبت اختلاف'}</Button><Button variant="secondary" onClick={() => setMode(null)}>بستن</Button></div>
        </div>
      )}
      {err && <p className="mt-2 text-sm text-bad" role="alert">{err}</p>}
    </li>
  );
}
