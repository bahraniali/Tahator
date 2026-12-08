/**
 * The builder's brokerage contract on a barter request (decision 0033): its fee and scope, drafted by the expert,
 * and «امضا ثبت شد» recorded by someone else once the builder signs on paper.
 *
 * Rules: the server decides who may draft, who may record the signature, and refuses the drafter as the signer;
 * the card says plainly what waits on the contract (names on the portal, building the deal).
 * Never: hides the card when there is no contract yet; shows a signed contract as editable.
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Badge, Button, Card, Dialog, ErrorBox, Field, FormError, Input, Skeleton, useForm, useLoad } from './ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { can, useMe } from '../main.tsx';
import { UI_LABEL } from '../../../shared/glossary.ts';
import { showInstant } from '../../../shared/time.ts';

interface Mandate { id: number; feeBp: number; scope: string | null; status: string; createdByName: string; signedByName: string | null; signedAt: string | null; partyName: string }

export function MandateCard(props: { caseId: number; active: boolean }) {
  const me = useMe();
  const q = useLoad(() => get<{ mandate: Mandate | null }>('mandates.show', { id: props.caseId }), [props.caseId]);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={2} />;
  const m = q.data.mandate;
  const sign = async () => {
    setBusy(true); setErr(null);
    try { await post('mandates.sign', { id: props.caseId }, {}); q.reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Card title="قرارداد کارگزاری">
      {!m && <p className="text-sm text-warn">هنوز تنظیم نشده. تا امضا نشود، سازنده نام پیشنهاددهنده‌ها را نمی‌بیند و معامله ساخته نمی‌شود.</p>}
      {m && (
        <div className="space-y-1 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            {m.status === 'signed' ? <Badge tone="ok"><Icon of="done" size="badge" />امضا شد</Badge> : <Badge tone="warn">منتظر امضای سازنده</Badge>}
            <span>کارمزد <span className="num">{(m.feeBp / 100).toLocaleString('fa-IR')}٪</span></span>
          </p>
          {m.scope && <p className="text-muted">{m.scope}</p>}
          <p className="text-xs text-muted">تنظیم: {m.createdByName}{m.signedByName && ` · امضا ثبت شد به دست ${m.signedByName}`}{m.signedAt && ` · ${showInstant(m.signedAt)}`}</p>
        </div>
      )}
      {props.active && m?.status !== 'signed' && (
        <div className="mt-2 flex flex-wrap gap-2">
          {can(me, 'deals.write') && <Button variant="secondary" onClick={() => setEditing(true)}>{m ? UI_LABEL.edit : 'تنظیم قرارداد'}</Button>}
          {m && can(me, 'contracts.write') && <Button busy={busy} onClick={sign}>امضای سازنده ثبت شد</Button>}
        </div>
      )}
      {err && <p className="mt-2 text-sm text-bad" role="alert">{err}</p>}
      {editing && <MandateDialog caseId={props.caseId} m={m} onClose={() => setEditing(false)} onDone={() => { setEditing(false); q.reload(); }} />}
    </Card>
  );
}

function MandateDialog(props: { caseId: number; m: Mandate | null; onClose: () => void; onDone: () => void }) {
  const f = useForm({ feePct: props.m ? String(props.m.feeBp / 100) : '', scope: props.m?.scope ?? '' });
  return (
    <Dialog open onClose={props.onClose} title="قرارداد کارگزاری">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('mandates.draft', { id: props.caseId }, { feeBp: Math.round(Number(v.feePct || 'x') * 100), scope: v.scope }, key); props.onDone(); })}>
        <Field label="کارمزد (٪ از ارزش معامله)" error={f.errors.feeBp}><Input id="md-fee" value={f.values.feePct} onChange={(v) => f.set('feePct', v)} inputMode="decimal" dir="ltr" /></Field>
        <Field label="موضوع" hint="مثلاً «تأمین آسانسور و نما در برابر واحدهای طبقهٔ پنجم»"><Input value={f.values.scope} onChange={(v) => f.set('scope', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}
