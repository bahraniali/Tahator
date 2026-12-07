/**
 * Disputes: the list by step deadline, and one dispute's page with its ladder, events, the next step, a repeat breach,
 * the four outcomes, closing, and the printable evidence bundle.
 *
 * Rules: the five steps are always visible with the current one marked and its due day; every action asks for a written note;
 * the outcome form shows only the fields that outcome needs.
 * Never: closes a dispute without a recorded outcome.
 */
import { useState } from 'react';
import { get, href, post } from '../lib/api.ts';
import { Link } from '../lib/router.tsx';
import { Badge, Button, Card, Empty, ErrorBox, Field, FormError, Input, Money, MoneyInput, PageHeader, Select, Skeleton, Tabs, Textarea, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { DISPUTE_OUTCOME_LABEL, DISPUTE_STEP_LABEL } from '../../../shared/glossary.ts';
import { showDay, showInstant } from '../../../shared/time.ts';

interface Row { id: number; caseId: number; caseNumber: string; caseTitle: string; step: number; stepDueDay: string; status: string; outcome: string | null; summary: string; breachCount: number; suspendedRials: number; againstName: string; raisedByName: string | null }
interface Dispute {
  id: number; caseId: number; caseNumber: string; caseTitle: string; step: number; stepName: string; stepDueDay: string; status: string; outcome: string | null; summary: string; breachCount: number; suspendedRials: number;
  againstPartyId: number; againstName: string; raisedByName: string | null; faultPartyId: number | null;
  obligation: { id: number; title: string; valueRials: number; dueDay: string; state: string; obligorPartyId: number; obligorName: string; beneficiaryPartyId: number; beneficiaryName: string } | null;
  events: { kind: string; text: string; at: string; byName: string | null }[];
  caseParties: { partyId: number; name: string; side: string }[];
  canWrite: boolean;
}

export function Disputes() {
  const [status, setStatus] = useState('open');
  const q = useLoad(() => get<Row[]>('disputes.list', { status }), [status]);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div>
      <PageHeader title="اختلاف‌ها" subtitle="نزدیک‌ترین مهلت بالا؛ هر اختلاف پنج گام دارد: اخطار، میانجی‌گری، کارشناسی، داوری، اجرا." />
      <Tabs tabs={[{ key: 'open', label: 'باز' }, { key: 'resolved', label: 'حل‌شده' }, { key: 'closed', label: 'بسته' }]} active={status} onChange={setStatus} />
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {!q.data && !q.error && <Skeleton />}
      {q.data && (q.data.length === 0 ? <Empty title="اختلافی نیست" text="اختلاف از روی یک تعهد در پرونده یا از درگاه طرف‌ها ثبت می‌شود." /> : (
        <ul className="space-y-2">
          {q.data.map((d) => (
            <li key={d.id}>
              <Link to={`/disputes/${d.id}`} className="block rounded-card border border-line bg-surface p-3 hover:bg-sunken">
                <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{d.caseNumber} — {d.caseTitle}</span>
                  <span className="flex gap-1"><Badge tone="brand">گام {d.step.toLocaleString('fa-IR')}: {DISPUTE_STEP_LABEL[d.step]}</Badge>{d.status === 'open' && d.stepDueDay < today && <Badge tone="bad">مهلت گذشت</Badge>}{d.outcome && <Badge tone="ok">{DISPUTE_OUTCOME_LABEL[d.outcome]}</Badge>}</span></div>
                <p className="mt-1 text-sm">{d.summary}</p>
                <p className="mt-1 text-xs text-muted">علیه {d.againstName}{d.raisedByName ? `، از طرف ${d.raisedByName}` : ''}، مهلت گام {showDay(d.stepDueDay)}{d.breachCount > 1 ? `، ${d.breachCount.toLocaleString('fa-IR')} تخلف` : ''}</p>
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

export function DisputeShow(props: { id: number }) {
  const q = useLoad(() => get<Dispute>('disputes.show', { id: props.id }), [props.id]);
  const toast = useToast();
  const [mode, setMode] = useState<'escalate' | 'breach' | 'resolve' | null>(null);
  const [busy, setBusy] = useState(false);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const d = q.data;
  const open = d.status === 'open';
  const closeIt = async () => {
    setBusy(true);
    try { await post('disputes.close', { id: d.id }, {}); toast({ tone: 'ok', text: 'اختلاف بسته شد.' }); q.reload(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title={`اختلاف ${d.id.toLocaleString('fa-IR')}`} subtitle={`${d.caseNumber} — ${d.caseTitle}`}
        actions={<><Link to={`/cases/${d.caseId}?tab=obligations`} className="text-sm text-brand">پرونده</Link>{d.canWrite && <a className="text-sm text-brand" href={href('disputes.bundle', { id: d.id })} target="_blank" rel="noopener">بسته مدارک برای کارشناس یا داور</a>}</>} />
      <ol className="flex gap-1 overflow-x-auto text-xs" aria-label="گام‌های اختلاف">
        {[1, 2, 3, 4, 5].map((s) => <li key={s} className={`whitespace-nowrap rounded-full px-3 py-1 ${s < d.step || !open ? 'bg-ok-soft text-ok' : s === d.step ? 'bg-brand text-on-brand' : 'bg-sunken text-muted'}`}>{s.toLocaleString('fa-IR')}. {DISPUTE_STEP_LABEL[s]}</li>)}
      </ol>
      <Card>
        <p className="font-medium">{d.summary}</p>
        <dl className="mt-2 grid gap-1 text-sm md:grid-cols-2">
          <div><dt className="inline text-muted">علیه: </dt><dd className="inline">{d.againstName}</dd></div>
          {d.raisedByName && <div><dt className="inline text-muted">از طرف: </dt><dd className="inline">{d.raisedByName}</dd></div>}
          {open && <div><dt className="inline text-muted">مهلت گام فعلی: </dt><dd className="inline">{showDay(d.stepDueDay)}</dd></div>}
          <div><dt className="inline text-muted">ارزش معلق: </dt><dd className="inline"><Money rials={d.suspendedRials} /></dd></div>
          {d.breachCount > 1 && <div><dt className="inline text-muted">تخلف تکراری: </dt><dd className="inline">{d.breachCount.toLocaleString('fa-IR')} بار</dd></div>}
          {d.outcome && <div><dt className="inline text-muted">نتیجه: </dt><dd className="inline">{DISPUTE_OUTCOME_LABEL[d.outcome]}</dd></div>}
        </dl>
        {d.obligation && <p className="mt-2 text-sm text-muted">تعهد: {d.obligation.title} — {d.obligation.obligorName} به {d.obligation.beneficiaryName} — <Money rials={d.obligation.valueRials} /></p>}
        {d.canWrite && (
          <div className="mt-3 flex flex-wrap gap-2">
            {open && d.step < 5 && <Button variant="secondary" onClick={() => setMode('escalate')}>رفتن به گام بعد</Button>}
            {open && <Button variant="secondary" onClick={() => setMode('breach')}>ثبت تخلف تکراری</Button>}
            {open && <Button onClick={() => setMode('resolve')}>ثبت نتیجه</Button>}
            {d.status === 'resolved' && <Button busy={busy} onClick={closeIt}>بستن اختلاف</Button>}
          </div>
        )}
      </Card>
      {mode === 'escalate' && <NoteForm title="نتیجه گام فعلی و دلیل رفتن به گام بعد" action="escalate" id={d.id} onDone={() => { setMode(null); q.reload(); }} onCancel={() => setMode(null)} />}
      {mode === 'breach' && <NoteForm title="تخلف تازه را شرح دهید (یک گام جلو می‌رود)" action="breach" id={d.id} onDone={() => { setMode(null); q.reload(); }} onCancel={() => setMode(null)} />}
      {mode === 'resolve' && <ResolveForm d={d} onDone={() => { setMode(null); q.reload(); }} onCancel={() => setMode(null)} />}
      <Card title="سابقه">
        <ul className="space-y-2 text-sm">{d.events.map((e, i) => <li key={i}><span className="text-xs text-muted">{showInstant(e.at)}{e.byName ? ` — ${e.byName}` : ''}</span><br />{e.text}</li>)}</ul>
      </Card>
    </div>
  );
}

function NoteForm(props: { title: string; action: 'escalate' | 'breach'; id: number; onDone: () => void; onCancel: () => void }) {
  const f = useForm({ note: '' });
  return (
    <Card title={props.title}>
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post(props.action === 'escalate' ? 'disputes.escalate' : 'disputes.breach', { id: props.id }, v, key); props.onDone(); })}>
        <Field label="یادداشت" error={f.errors.note}><Textarea value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت</Button><Button variant="secondary" onClick={props.onCancel}>بستن</Button></div>
      </form>
    </Card>
  );
}

function ResolveForm(props: { d: Dispute; onDone: () => void; onCancel: () => void }) {
  const o = props.d.obligation;
  const f = useForm({ outcome: 'settlement', note: '', faultPartyId: String(props.d.againstPartyId), newDueDay: '', correctiveTitle: '', compensationRials: null as number | null, replacementPartyId: '' });
  const parties = useLoad(() => get<{ id: number; name: string; roles: string[] }[]>('parties.list'));
  const out = f.values.outcome;
  return (
    <Card title="نتیجه اختلاف">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('disputes.resolve', { id: props.d.id }, { outcome: v.outcome, note: v.note, faultPartyId: Number(v.faultPartyId), newDueDay: v.newDueDay || undefined, correctiveTitle: v.correctiveTitle || undefined, compensationRials: v.compensationRials ?? undefined, replacementPartyId: v.replacementPartyId ? Number(v.replacementPartyId) : undefined }, key);
        props.onDone();
      })}>
        <Field label="نتیجه"><Select value={out} onChange={(v) => f.set('outcome', v)} options={Object.entries(DISPUTE_OUTCOME_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        {o && <Field label="مقصر" error={f.errors.faultPartyId}><Select value={f.values.faultPartyId} onChange={(v) => f.set('faultPartyId', v)} options={[{ value: String(o.obligorPartyId), label: o.obligorName }, { value: String(o.beneficiaryPartyId), label: o.beneficiaryName }]} /></Field>}
        {(out === 'settlement' || out === 'compensation' || out === 'replacement') && <Field label="مهلت تازه (میلادی، خالی = دو هفته)" error={f.errors.newDueDay}><Input value={f.values.newDueDay} onChange={(v) => f.set('newDueDay', v)} dir="ltr" placeholder="2027-01-10" /></Field>}
        {out === 'settlement' && <Field label="کار اصلاحی (اختیاری)"><Input value={f.values.correctiveTitle} onChange={(v) => f.set('correctiveTitle', v)} placeholder="مثلاً تعویض پمپ معیوب" /></Field>}
        {out === 'compensation' && <Field label="مبلغ جبران" error={f.errors.compensationRials}><MoneyInput rials={f.values.compensationRials} onChange={(v) => f.set('compensationRials', v)} /></Field>}
        {out === 'replacement' && <Field label="تأمین‌کننده جایگزین" error={f.errors.replacementPartyId}><Select value={f.values.replacementPartyId} onChange={(v) => f.set('replacementPartyId', v)} placeholder="انتخاب کنید" options={(parties.data ?? []).filter((p) => (p.roles.includes('supplier') || p.roles.includes('service_provider')) && p.id !== props.d.againstPartyId).map((p) => ({ value: String(p.id), label: p.name }))} /></Field>}
        {out === 'termination' && <p className="rounded-lg bg-bad-soft p-2 text-sm text-bad">فسخ: سهم‌های کسب‌نشده برمی‌گردد، ضمانت مقصر ضبط و پرونده فسخ می‌شود.</p>}
        <Field label="خلاصه توافق یا رأی" error={f.errors.note}><Textarea value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
        <FormError message={f.errors.form ?? f.errors.outcome} />
        <div className="flex gap-2"><Button type="submit" variant={out === 'termination' ? 'danger' : 'primary'} busy={f.busy}>ثبت نتیجه</Button><Button variant="secondary" onClick={props.onCancel}>بستن</Button></div>
      </form>
    </Card>
  );
}


