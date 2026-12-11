/**
 * A party's brokerage contract (decisions 0033, 0037): builder or supplier, its fee (taken after delivery) and scope, drafted by the
 * expert, and the party's signature recorded by someone else, with the signed scan and the day it was signed.
 *
 * Rules: the server decides who may draft, who may record the signature, and refuses the drafter as the signer;
 * the card says plainly what waits on the contract (names on the portal, signing an agreement);
 * a button names the act to do («ثبت امضای سازنده»), a badge names what is done («امضا شد»).
 * Never: hides the card when there is no contract yet; shows a signed contract as editable; a button worded as if it were already done.
 */
import { useState } from 'react';
import { get, href, post, postFile } from '../lib/api.ts';
import { Badge, Button, Card, DateField, Dialog, ErrorBox, Field, FormError, Input, Skeleton, useForm, useLoad } from './ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { can, useMe } from '../main.tsx';
import { UI_LABEL } from '../../../shared/glossary.ts';
import { showDay, showInstant } from '../../../shared/time.ts';

interface Mandate { id: number; side: string; feeBp: number; scope: string | null; status: string; createdByName: string; signedByName: string | null; signedAt: string | null; signedOn: string | null; signedDocumentId: number | null; partyId: number; partyName: string }

export function MandateCard(props: { partyId: number; side: 'builder' | 'supplier'; active?: boolean; onChange?: () => void }) {
  const me = useMe();
  const q = useLoad(() => get<{ mandate: Mandate | null }>('parties.mandate', { id: props.partyId }), [props.partyId]);
  const [editing, setEditing] = useState(false);
  const [signing, setSigning] = useState(false);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={2} />;
  const m = q.data.mandate;
  return (
    <Card title="قرارداد کارگزاری">
      {!m && <p className="text-sm text-warn">هنوز تنظیم نشده. تا امضا نشود، {props.side === 'builder' ? 'سازنده نام پیشنهاددهنده‌ها را نمی‌بیند و ' : ''}هیچ توافقی با این طرف امضا نمی‌شود.</p>}
      {m && (
        <div className="space-y-1 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            {m.status === 'signed' ? <Badge tone="ok"><Icon of="done" size="badge" />امضا شد</Badge> : <Badge tone="warn">منتظر امضا</Badge>}
            <span>کارمزد پس از تحویل <span className="num">{(m.feeBp / 100).toLocaleString('fa-IR')}٪</span></span>
          </p>
          {m.scope && <p className="text-muted">{m.scope}</p>}
          {m.signedOn && <p>روز امضا: {showDay(m.signedOn)}{m.signedDocumentId && <> · <a className="text-brand underline" href={href('documents.download', { id: m.signedDocumentId })} target="_blank" rel="noopener">فایل امضاشده</a></>}</p>}
          <p className="text-xs text-muted">تنظیم: {m.createdByName}{m.signedByName && ` · ثبت امضا: ${m.signedByName}`}{m.signedAt && ` · ${showInstant(m.signedAt)}`}</p>
        </div>
      )}
      {props.active !== false && m?.status !== 'signed' && (
        <div className="mt-2 flex flex-wrap gap-2">
          {can(me, 'deals.write') && <Button variant="secondary" onClick={() => setEditing(true)}>{m ? UI_LABEL.edit : 'تنظیم قرارداد'}</Button>}
          {m && (can(me, 'contracts.write') || can(me, 'deals.write')) && <Button icon="signParty" onClick={() => setSigning(true)}>ثبت امضای طرف</Button>}
        </div>
      )}
      {signing && m && <SignDialog partyId={props.partyId} onClose={() => setSigning(false)} onDone={() => { setSigning(false); q.reload(); props.onChange?.(); }} />}
      {editing && <MandateDialog partyId={props.partyId} side={props.side} m={m} onClose={() => setEditing(false)} onDone={() => { setEditing(false); q.reload(); props.onChange?.(); }} />}
    </Card>
  );
}

function MandateDialog(props: { partyId: number; side: 'builder' | 'supplier'; m: Mandate | null; onClose: () => void; onDone: () => void }) {
  const f = useForm({ feePct: props.m ? String(props.m.feeBp / 100) : '', scope: props.m?.scope ?? '' });
  return (
    <Dialog open onClose={props.onClose} title="قرارداد کارگزاری">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('parties.mandateDraft', { id: props.partyId }, { side: props.side, feeBp: Math.round(Number(v.feePct || 'x') * 100), scope: v.scope }, key); props.onDone(); })}>
        <Field label="کارمزد (٪ از آنچه این طرف می‌گیرد، پس از تحویل)" error={f.errors.feeBp}><Input id="md-fee" value={f.values.feePct} onChange={(v) => f.set('feePct', v)} inputMode="decimal" dir="ltr" /></Field>
        <Field label="موضوع" hint="مثلاً «تأمین آسانسور و نما در برابر واحدهای طبقهٔ پنجم»"><Input value={f.values.scope} onChange={(v) => f.set('scope', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

/** Records the party's signature: the scan or photo of the signed contract, and the day it was signed. */
function SignDialog(props: { partyId: number; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [uploaded, setUploaded] = useState<{ file: File; id: number } | null>(null);
  const f = useForm({ signedOn: '' });
  return (
    <Dialog open onClose={props.onClose} title="ثبت امضای قرارداد کارگزاری">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        if (!file) throw new Error('فایل قرارداد امضاشده را بگذارید.');
        const documentId = uploaded?.file === file ? uploaded.id : (await postFile<{ id: number }>('documents.put', { ownerType: 'party', ownerId: props.partyId, name: file.name, kind: 'contract' }, file)).id;
        setUploaded({ file, id: documentId });
        await post('parties.mandateSign', { id: props.partyId }, { documentId, signedOn: v.signedOn }, key);
        props.onDone();
      })}>
        <Field label="عکس یا PDF قرارداد امضاشده" error={f.errors.file} id="ms-file">
          <input id="ms-file" type="file" accept="image/*,application/pdf" className="block w-full text-sm file:me-3 file:min-h-11 file:rounded-ctl file:border-0 file:bg-sunken file:px-3"
            onChange={(e: { target: HTMLInputElement }) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="روز امضا" error={f.errors.signedOn}><DateField value={f.values.signedOn} onChange={(d) => f.set('signedOn', d)} yearsBack={1} yearsAhead={0} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت امضا</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}
