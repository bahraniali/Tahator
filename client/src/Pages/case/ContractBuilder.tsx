/**
 * The contract builder: eight short steps on a phone — type (or «مثل قرارداد قبلی»), parties, items, period and place, guarantees,
 * clauses with their numbers, special clauses, then the text preview and the draft.
 *
 * Rules: steps 2, 3 and 5 only show what the deal already holds (changes are made in the deal tab); the preview is the server's text;
 *        a special clause says that a legal review comes before signing; the choices stay on the device until the draft is made.
 * Never: writes contract text on the device; hides that the template is a sample until the lawyer approves it.
 */
import { useEffect, useState } from 'react';
import { get, post } from '../../lib/api.ts';
import { Badge, Button, DateField, Dialog, ErrorBox, Field, FormError, Input, Money, Skeleton, Textarea, cx, useLoad } from '../../Components/ui.tsx';
import { Icon } from '../../lib/icons.tsx';
import { GUARANTEE_KIND_LABEL, LEG_KIND_LABEL, SIDE_LABEL, UI_LABEL } from '../../../../shared/glossary.ts';
import { showDay } from '../../../../shared/time.ts';
import type { ContractChoices, DealData } from './DealPanel.tsx';

interface Param { name: string; label: string; value: string }
interface Builder {
  defaultTemplate: string; templates: { key: string; name: string }[];
  clauses: { key: string; title: string; body: string; params: Param[]; defaultOn: boolean }[];
  previous: { id: number; version: number; number: string; title: string; signedAt: string | null; choices: ContractChoices }[];
}

const STEPS = ['نوع قرارداد', 'طرف‌ها', 'اقلام', 'زمان و محل', 'تضمین‌ها', 'بندها', 'بند ویژه', 'متن و ثبت'];
const fa = (n: number) => n.toLocaleString('fa-IR');

export function ContractBuilder(props: { d: DealData; mode: 'draft' | 'amend'; amendOf?: number; start?: ContractChoices | null; onClose: () => void; onDone: () => void }) {
  const d = props.d;
  const b = useLoad(() => get<Builder>('contracts.builder', { id: d.deal!.id }), [d.deal!.id]);
  const [step, setStep] = useState(0);
  const [ch, setCh] = useState<ContractChoices | null>(props.start ?? null);
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ body: string; needsLegal: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (b.data && !ch) setCh({ templateKey: b.data.defaultTemplate, clauses: b.data.clauses.filter((c) => c.defaultOn).map((c) => ({ key: c.key })), custom: [] });
  }, [b.data]);
  useEffect(() => {
    if (step !== 7 || !ch) return;
    setPreview(null); setErr(null);
    post<{ body: string; needsLegal: boolean }>('contracts.preview', { id: d.deal!.id }, { choices: ch }).then(setPreview).catch((e: Error) => setErr(e.message));
  }, [step]);
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      if (props.mode === 'amend') await post('contracts.amend', { id: props.amendOf! }, { reason, choices: ch });
      else await post('contracts.draft', { id: d.deal!.id }, { choices: ch });
      props.onDone();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const set = (patch: Partial<ContractChoices>) => setCh((x) => ({ ...(x ?? {}), ...patch }));
  const title = props.mode === 'amend' ? 'الحاقیه' : 'قراردادساز';
  return (
    <Dialog open title={title} onClose={props.onClose}>
      {b.error ? <ErrorBox message={b.error} retry={b.reload} /> : !b.data || !ch ? <Skeleton lines={5} /> : (
        <div className="space-y-3">
          <ol className="flex gap-1 overflow-x-auto pb-1 text-xs" aria-label="گام‌ها">
            {STEPS.map((s, i) => <li key={s}><button type="button" onClick={() => setStep(i)} aria-current={i === step ? 'step' : undefined}
              className={cx('min-h-9 whitespace-nowrap rounded-full px-3', i === step ? 'bg-brand text-on-brand' : i < step ? 'bg-ok-soft text-ok' : 'bg-sunken text-muted')}>{fa(i + 1)}. {s}</button></li>)}
          </ol>
          <h3 className="font-bold">{STEPS[step]}</h3>
          {step === 0 && <StepType b={b.data} ch={ch} set={set} load={(c) => setCh({ ...c })} />}
          {step === 1 && <ul className="space-y-1 text-sm">{d.parties.map((p) => <li key={p.partyId} className="flex justify-between"><span>{p.name}</span><Badge tone="neutral">{SIDE_LABEL[p.side] ?? p.side}</Badge></li>)}</ul>}
          {step === 2 && (d.legs.length ? <ul className="space-y-1 text-sm">{d.legs.map((l) => <li key={l.id} className="flex justify-between gap-2"><span>{LEG_KIND_LABEL[l.kind]}: {l.title} <span className="text-muted">({l.fromName} ← {l.toName}{l.dueDay ? ` · ${showDay(l.dueDay)}` : ''})</span></span><Money rials={l.valueRials} /></li>)}</ul> : <p className="text-sm text-muted">قلمی نیست؛ در زبانهٔ معامله اضافه کنید.</p>)}
          {step === 3 && (
            <div className="space-y-3">
              <Field label="شروع"><DateField optional yearsAhead={5} value={ch.startDay ?? ''} onChange={(v) => set({ startDay: v || undefined })} /></Field>
              <Field label="پایان"><DateField optional yearsAhead={8} value={ch.endDay ?? ''} onChange={(v) => set({ endDay: v || undefined })} /></Field>
              <Field label="محل اجرا"><Input value={ch.place ?? ''} onChange={(v) => set({ place: v })} placeholder="تهران، پروژهٔ …" /></Field>
            </div>
          )}
          {step === 4 && (d.guarantees.length ? <ul className="space-y-1 text-sm">{d.guarantees.map((g) => <li key={g.id} className="flex justify-between gap-2"><span>{GUARANTEE_KIND_LABEL[g.kind]} از {g.partyName}</span><Money rials={g.amountRials} /></li>)}</ul> : <p className="text-sm text-muted">تضمینی ثبت نشده؛ متن «هنوز ثبت نشده» می‌نویسد.</p>)}
          {step === 5 && <StepClauses b={b.data} ch={ch} set={set} />}
          {step === 6 && <StepCustom ch={ch} set={set} />}
          {step === 7 && (
            <div className="space-y-2">
              <p className="flex items-center gap-1 text-sm text-warn"><Icon of="warning" size="badge" />قالب نمونه است؛ وکیل تأیید کند.</p>
              {preview?.needsLegal && <p className="rounded-ctl bg-warn-soft p-2 text-sm text-warn">بند ویژه دارد؛ پیش از امضا، نفر دوم بازبینی حقوقی می‌کند.</p>}
              {props.mode === 'amend' && <Field label="دلیل الحاقیه"><Input value={reason} onChange={setReason} /></Field>}
              {err ? <FormError message={err} /> : !preview ? <Skeleton lines={6} /> : <pre className="max-h-[45dvh] overflow-auto whitespace-pre-wrap rounded-ctl bg-sunken p-3 text-sm leading-7">{preview.body}</pre>}
            </div>
          )}
          <div className="flex gap-2 pt-1">
            {step > 0 && <Button variant="secondary" onClick={() => setStep(step - 1)}>قبلی</Button>}
            {step < 7 ? <Button onClick={() => setStep(step + 1)}>بعدی</Button>
              : <Button busy={busy} disabled={!preview || (props.mode === 'amend' && !reason.trim())} onClick={() => void save()}>{props.mode === 'amend' ? 'ساختن الحاقیه' : 'ساختن پیش‌نویس'}</Button>}
          </div>
        </div>
      )}
    </Dialog>
  );
}

function StepType(props: { b: Builder; ch: ContractChoices; set: (p: Partial<ContractChoices>) => void; load: (c: ContractChoices) => void }) {
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="نوع قرارداد" className="flex flex-wrap gap-2">
        {props.b.templates.map((t) => (
          <button key={t.key} type="button" role="radio" aria-checked={props.ch.templateKey === t.key} onClick={() => props.set({ templateKey: t.key })}
            className={cx('press min-h-11 rounded-ctl border px-3 text-sm', props.ch.templateKey === t.key ? 'border-brand bg-brand-soft text-brand' : 'border-line')}>{t.name}</button>
        ))}
      </div>
      {props.b.previous.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-semibold">مثل قرارداد قبلی</p>
          <ul className="space-y-1">{props.b.previous.map((p) => (
            <li key={p.id}><button type="button" className="press flex min-h-11 w-full items-center justify-between rounded-ctl border border-line px-3 text-start text-sm" onClick={() => props.load(p.choices)}>
              <span>{p.number} — {p.title}</span><span className="text-xs text-brand">برداشتن بندها</span>
            </button></li>
          ))}</ul>
        </div>
      )}
    </div>
  );
}

function StepClauses(props: { b: Builder; ch: ContractChoices; set: (p: Partial<ContractChoices>) => void }) {
  const on = new Map((props.ch.clauses ?? []).map((c) => [c.key, c]));
  const toggle = (key: string) => props.set({ clauses: on.has(key) ? (props.ch.clauses ?? []).filter((c) => c.key !== key) : [...(props.ch.clauses ?? []), { key }] });
  const setVal = (key: string, name: string, v: string) => props.set({ clauses: (props.ch.clauses ?? []).map((c) => c.key === key ? { ...c, values: { ...(c.values ?? {}), [name]: v } } : c) });
  return (
    <ul className="space-y-2">
      {props.b.clauses.map((c) => {
        const chosen = on.get(c.key);
        return (
          <li key={c.key} className={cx('rounded-ctl border p-2', chosen ? 'border-brand' : 'border-line')}>
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="size-5" checked={!!chosen} onChange={() => toggle(c.key)} />{c.title}
            </label>
            {chosen && c.params.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {c.params.map((p) => <Field key={p.name} label={p.label}><Input value={chosen.values?.[p.name] ?? p.value} onChange={(v) => setVal(c.key, p.name, v)} /></Field>)}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function StepCustom(props: { ch: ContractChoices; set: (p: Partial<ContractChoices>) => void }) {
  const [t, setT] = useState('');
  const [body, setBody] = useState('');
  const list = props.ch.custom ?? [];
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted">بندی که در کتابخانه نیست. با بند ویژه، پیش از امضا نفر دوم بازبینی حقوقی می‌کند.</p>
      {list.map((c, i) => (
        <div key={i} className="rounded-ctl border border-warn p-2 text-sm">
          <p className="font-semibold">{c.title}</p><p className="whitespace-pre-line">{c.body}</p>
          <button type="button" className="min-h-11 text-bad" onClick={() => props.set({ custom: list.filter((_, j) => j !== i) })}>{UI_LABEL.remove}</button>
        </div>
      ))}
      <Field label="عنوان بند"><Input value={t} onChange={setT} /></Field>
      <Field label="متن بند"><Textarea rows={3} value={body} onChange={setBody} /></Field>
      <Button variant="secondary" disabled={!t.trim() || !body.trim()} onClick={() => { props.set({ custom: [...list, { title: t.trim(), body: body.trim() }] }); setT(''); setBody(''); }}>{UI_LABEL.add}</Button>
    </div>
  );
}
