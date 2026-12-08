/**
 * The contract tab: the eight-step builder makes the draft, legal review when it has a special clause, sign (a second person),
 * register at the notary, amend as a new version the parties accept in the portal, read the text, its fingerprint and its verification code.
 *
 * Rules: the signed text is shown read-only with its SHA-256; signing is refused for the drafter (the server says why).
 * Never: lets a signed text be edited.
 */
import { useState } from 'react';
import { post } from '../../lib/api.ts';
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, MetaRow, Skeleton, useForm, useToast } from '../../Components/ui.tsx';
import { CONTRACT_STATUS_LABEL, UI_LABEL } from '../../../../shared/glossary.ts';
import { can, useMe } from '../../main.tsx';
import { showInstant } from '../../../../shared/time.ts';
import { Files } from '../../Components/Files.tsx';
import type { CaseData } from '../CaseShow.tsx';
import { Icon } from '../../lib/icons.tsx';
import { useDeal } from './DealPanel.tsx';
import { ContractBuilder } from './ContractBuilder.tsx';

const TONE: Record<string, 'neutral' | 'ok' | 'warn' | 'bad' | 'brand'> = { draft: 'warn', signed: 'ok', registered: 'ok', void: 'neutral' };

export function ContractPanel(props: { c: CaseData; onChange: () => void }) {
  const q = useDeal(props.c.id);
  const me = useMe();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [builder, setBuilder] = useState<null | { mode: 'draft' | 'amend'; amendOf?: number }>(null);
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
        <Card title="قرارداد تازه">
          <p className="mb-2 flex items-center gap-1 text-sm text-warn"><Icon of="warning" size="badge" />قالب نمونه است؛ وکیل تأیید کند.</p>
          <Button onClick={() => setBuilder({ mode: 'draft' })}><Icon of="contracts" />قراردادساز</Button>
        </Card>
      )}
      {d.contracts.length === 0 && !(write && d.deal.status === 'approved') && <Empty icon="open" title="قراردادی نیست" />}
      {d.contracts.map((k) => (
        <Card key={k.id} title={`نسخه ${k.version.toLocaleString('fa-IR')}`} actions={<Badge tone={TONE[k.status]}>{CONTRACT_STATUS_LABEL[k.status]}</Badge>}>
          <MetaRow items={[
            { icon: 'person', label: 'تنظیم', text: <>{k.createdBy} · {showInstant(k.createdAt)}</> },
            !!k.signedBy && { icon: 'signed', label: 'امضا', text: <>{k.signedBy} · {showInstant(k.signedAt)}</> },
            !!k.registrationCode && { icon: 'regNo', label: 'شماره ثبت', text: <bdi className="num">{k.registrationCode}</bdi> },
          ]} />
          {k.amendReason && <p className="mt-1 text-sm">الحاقیه: {k.amendReason}</p>}
          {k.needsLegal && <p className="mt-1">{k.legalAt ? <Badge tone="ok">بازبینی حقوقی شد</Badge> : <Badge tone="warn">بند ویژه؛ منتظر بازبینی حقوقی</Badge>}</p>}
          {!!k.previousId && k.status === 'draft' && (
            <div className="mt-1 text-sm">
              {k.acceptances?.map((a) => <p key={a.name}>{a.name}: {a.decision === 'accept' ? 'پذیرفت' : `نپذیرفت (${a.reason ?? ''})`}</p>)}
              {!!k.waitingFor?.length && <p className="text-warn">منتظر پذیرش: {k.waitingFor.join('، ')}</p>}
            </div>
          )}
          {k.verifyCode && <p className="mt-1 text-xs text-muted">کد استعلام: <a className="num text-brand underline" href={`/verify/${k.verifyCode}`} target="_blank" rel="noreferrer">{k.verifyCode}</a></p>}
          <details className="mt-1 text-xs text-muted"><summary className="cursor-pointer">کد امضا</summary><span className="num break-all">{k.sha256}</span></details>
          <details className="mt-2" open={k.status === 'draft'}>
            <summary className="cursor-pointer text-sm text-brand">متن قرارداد</summary>
            <pre className="mt-2 max-h-[60dvh] overflow-auto whitespace-pre-wrap rounded-ctl bg-sunken p-3 text-sm leading-7">{k.body}</pre>
          </details>
          {write && k.status === 'draft' && k.needsLegal && !k.legalAt && <Button className="mt-3" variant="secondary" busy={busy === `legal${k.id}`} onClick={() => act(`legal${k.id}`, () => post('contracts.legal', { id: k.id }, {}), 'بازبینی حقوقی ثبت شد.')}>بازبینی حقوقی (نفر دوم)</Button>}
          {write && k.status === 'draft' && <Button className="mt-3" busy={busy === `sign${k.id}`} onClick={() => act(`sign${k.id}`, () => post('contracts.sign', { id: k.id }, {}), 'امضا شد؛ سهم‌ها قفل شد.')}><Icon of="signed" />امضا (نفر دوم)</Button>}
          {write && k.status === 'signed' && <RegisterForm id={k.id} onDone={() => { q.reload(); props.onChange(); }} />}
          {write && (k.status === 'signed' || k.status === 'registered') && !draft && <Button className="mt-3" variant="ghost" onClick={() => setBuilder({ mode: 'amend', amendOf: k.id })}>الحاقیه</Button>}
        </Card>
      ))}
      {current && <Files ownerType="contract" ownerId={current.id} title="پیوست‌ها" />}
      {builder && <ContractBuilder d={d} mode={builder.mode} amendOf={builder.amendOf} start={builder.mode === 'amend' ? current?.choices ?? null : null}
        onClose={() => setBuilder(null)} onDone={() => { setBuilder(null); toast({ tone: 'ok', text: builder.mode === 'amend' ? 'الحاقیه ساخته شد؛ طرف‌ها در درگاه می‌پذیرند.' : 'پیش‌نویس ساخته شد.' }); q.reload(); props.onChange(); }} />}
    </div>
  );
}

function RegisterForm(props: { id: number; onDone: () => void }) {
  const f = useForm({ code: '' });
  return (
    <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={f.submit(async (v, key) => { await post('contracts.register', { id: props.id }, v, key); props.onDone(); })}>
      <div className="min-w-48 flex-1"><Field label="شماره ثبت" error={f.errors.code ?? f.errors.form}><Input value={f.values.code} onChange={(v) => f.set('code', v)} /></Field></div>
      <Button type="submit" variant="secondary" busy={f.busy}>{UI_LABEL.save}</Button>
    </form>
  );
}
