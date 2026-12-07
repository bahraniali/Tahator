/**
 * The contract tab: draft from the template, sign (a second person), register at the notary, amend as a new version, read the text and its fingerprint.
 *
 * Rules: the signed text is shown read-only with its SHA-256; signing is refused for the drafter (the server says why).
 * Never: lets a signed text be edited.
 */
import { useState } from 'react';
import { post } from '../../lib/api.ts';
import { Badge, Button, Card, Empty, ErrorBox, Field, FormError, Input, Skeleton, useForm, useToast } from '../../Components/ui.tsx';
import { can, useMe } from '../../main.tsx';
import { showInstant } from '../../../../shared/time.ts';
import { Files } from '../../Components/Files.tsx';
import type { CaseData } from '../CaseShow.tsx';
import { useDeal } from './DealPanel.tsx';

const STATUS: Record<string, [string, 'neutral' | 'ok' | 'warn' | 'bad' | 'brand']> = { draft: ['پیش‌نویس', 'warn'], signed: ['امضاشده', 'ok'], registered: ['ثبت در دفترخانه', 'ok'], void: ['جایگزین شد', 'neutral'] };

export function ContractPanel(props: { c: CaseData; onChange: () => void }) {
  const q = useDeal(props.c.id);
  const me = useMe();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={4} />;
  const d = q.data;
  if (!d.deal) return <Empty icon="open" title="هنوز معامله‌ای نیست" />;
  const write = can(me, 'contracts.write') && props.c.status === 'active';
  const act = async (name: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(name);
    try { await fn(); toast({ tone: 'ok', text: ok }); q.reload(); props.onChange(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(null); }
  };
  const current = d.contracts.find((k) => k.status === 'signed' || k.status === 'registered');
  const draft = d.contracts.find((k) => k.status === 'draft');
  return (
    <div className="space-y-4">
      {write && d.deal.status === 'approved' && !draft && !current && (
        <Card title="تنظیم قرارداد">
          <p className="mb-2 text-sm text-muted">متن از قالب و اقلام تأییدشده ساخته می‌شود. قالب فعلی نمونه است و پیش از استفاده واقعی باید وکیل تأییدش کند.</p>
          <Button busy={busy === 'draft'} onClick={() => act('draft', () => post('contracts.draft', { id: d.deal!.id }, {}), 'پیش‌نویس ساخته شد.')}>ساختن پیش‌نویس</Button>
        </Card>
      )}
      {d.contracts.length === 0 && !(write && d.deal.status === 'approved') && <Empty title="قراردادی نیست" text="پس از تأیید کمیته، حقوقی پیش‌نویس را می‌سازد." />}
      {d.contracts.map((k) => (
        <Card key={k.id} title={`نسخه ${k.version.toLocaleString('fa-IR')}`} actions={<Badge tone={STATUS[k.status]![1]}>{STATUS[k.status]![0]}</Badge>}>
          <p className="text-xs text-muted">تنظیم: {k.createdBy} — {showInstant(k.createdAt)}{k.signedBy ? `، امضا: ${k.signedBy} — ${showInstant(k.signedAt)}` : ''}{k.registrationCode ? `، شماره ثبت: ${k.registrationCode}` : ''}</p>
          <details className="mt-1 text-xs text-muted"><summary className="cursor-pointer">کد امضا</summary><span className="num break-all">{k.sha256}</span></details>
          <details className="mt-2" open={k.status === 'draft'}>
            <summary className="cursor-pointer text-sm text-brand">متن قرارداد</summary>
            <pre className="mt-2 max-h-[60dvh] overflow-auto whitespace-pre-wrap rounded-lg bg-sunken p-3 text-sm leading-7">{k.body}</pre>
          </details>
          {write && k.status === 'draft' && <Button className="mt-3" busy={busy === `sign${k.id}`} onClick={() => act(`sign${k.id}`, () => post('contracts.sign', { id: k.id }, {}), 'قرارداد امضا شد و سهم‌ها قفل شد.')}>ثبت امضا (نفر دوم)</Button>}
          {write && k.status === 'signed' && <RegisterForm id={k.id} onDone={() => { q.reload(); props.onChange(); }} />}
          {write && (k.status === 'signed' || k.status === 'registered') && !draft && <AmendForm id={k.id} onDone={() => { q.reload(); props.onChange(); }} />}
        </Card>
      ))}
      {current && <Files ownerType="contract" ownerId={current.id} title="نسخه امضاشده و پیوست‌ها" />}
    </div>
  );
}

function RegisterForm(props: { id: number; onDone: () => void }) {
  const f = useForm({ code: '' });
  return (
    <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={f.submit(async (v, key) => { await post('contracts.register', { id: props.id }, v, key); props.onDone(); })}>
      <div className="min-w-48 flex-1"><Field label="شماره ثبت دفترخانه" error={f.errors.code ?? f.errors.form}><Input value={f.values.code} onChange={(v) => f.set('code', v)} /></Field></div>
      <Button type="submit" variant="secondary" busy={f.busy}>ثبت</Button>
    </form>
  );
}

function AmendForm(props: { id: number; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const f = useForm({ reason: '' });
  if (!open) return <Button className="mt-3" variant="ghost" onClick={() => setOpen(true)}>الحاقیه</Button>;
  return (
    <form className="mt-3 space-y-2" onSubmit={f.submit(async (v, key) => { await post('contracts.amend', { id: props.id }, v, key); setOpen(false); props.onDone(); })}>
      <Field label="دلیل الحاقیه" error={f.errors.reason}><Input value={f.values.reason} onChange={(v) => f.set('reason', v)} /></Field>
      <FormError message={f.errors.form} />
      <div className="flex gap-2"><Button type="submit" busy={f.busy}>ساختن نسخه تازه</Button><Button variant="secondary" onClick={() => setOpen(false)}>بستن</Button></div>
    </form>
  );
}
