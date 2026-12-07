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
import { Link, navigate, useQuery } from '../lib/router.tsx';
import { can, useMe } from '../main.tsx';
import { DateField, Badge, Button, Card, Dialog, Empty, ErrorBox, Field, FormError, Input, MetaRow, Money, MoneyInput, PageHeader, Select, Skeleton, StatusPill, Tabs, Textarea, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { Icon } from '../lib/icons.tsx';
import { DISPUTE_CHANNEL_LABEL, DISPUTE_OUTCOME_LABEL, DISPUTE_STEP_LABEL, NAV_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { showDay, showInstant } from '../../../shared/time.ts';
import { usePageData, useQueryState } from '../lib/page.ts';

interface Row { id: number; caseId: number; caseNumber: string; caseTitle: string; step: number; stepDueDay: string; status: string; outcome: string | null; summary: string; breachCount: number; suspendedRials: number; againstName: string; raisedByName: string | null }
interface Dispute {
  id: number; caseId: number; caseNumber: string; caseTitle: string; step: number; stepName: string; stepDueDay: string; status: string; outcome: string | null; summary: string; breachCount: number; suspendedRials: number;
  againstPartyId: number; againstName: string; raisedByName: string | null; faultPartyId: number | null;
  obligation: { id: number; title: string; valueRials: number; dueDay: string; state: string; obligorPartyId: number; obligorName: string; beneficiaryPartyId: number; beneficiaryName: string } | null;
  events: { kind: string; text: string; at: string; byName: string | null }[];
  caseParties: { partyId: number; name: string; side: string }[];
  canWrite: boolean;
}

export function Disputes(props: { status: string }) {
  const [status, setStatus] = useQueryState('status', props.status);
  const q = usePageData<Row[]>();
  const today = new Date().toISOString().slice(0, 10);
  const me = useMe();
  const [open, setOpen] = useState(useQuery('new') === '1');
  return (
    <div>
      <PageHeader title={NAV_LABEL.disputes} actions={can(me, 'disputes.write') ? <Button onClick={() => setOpen(true)}>ثبت اختلاف</Button> : undefined} />
      <NewDispute open={open} onClose={() => setOpen(false)} />
      <Tabs tabs={[{ key: 'open', label: 'باز' }, { key: 'resolved', label: 'حل‌شده' }, { key: 'closed', label: 'بسته' }]} active={status} onChange={setStatus} />
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {!q.data && !q.error && <Skeleton />}
      {q.data && (q.data.length === 0 ? <Empty icon="disputes" title="اختلافی نیست" /> : (
        <ul className="space-y-2">
          {q.data.map((d) => (
            <li key={d.id}>
              <Link to={`/disputes/${d.id}`} className="block rounded-card border border-line bg-surface p-3 hover:bg-sunken">
                <div className="flex flex-wrap justify-between gap-2"><span className="font-medium"><bdi className="num">{d.caseNumber}</bdi> · {d.caseTitle}</span>
                  <span className="flex gap-1"><Badge tone="brand">گام {d.step.toLocaleString('fa-IR')}: {DISPUTE_STEP_LABEL[d.step]}</Badge>{d.status === 'open' && d.stepDueDay < today && <StatusPill status="late" />}{d.outcome && <Badge tone="ok">{DISPUTE_OUTCOME_LABEL[d.outcome]}</Badge>}</span></div>
                <p className="mt-1 text-sm">{d.summary}</p>
                <MetaRow className="mt-1" items={[
                  { icon: 'parties', label: 'از ← علیه', text: <>{d.raisedByName ? `${d.raisedByName} ← ` : ''}{d.againstName}</> },
                  { icon: 'due', label: 'مهلت گام', text: showDay(d.stepDueDay) },
                  d.breachCount > 1 && { icon: 'warning', text: `${d.breachCount.toLocaleString('fa-IR')} تخلف` },
                ]} />
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

interface Candidate { id: number; title: string; kind: string; state: string; dueDay: string; valueRials: number; caseId: number; caseNumber: string; caseTitle: string; obligorPartyId: number; obligorName: string; beneficiaryPartyId: number; beneficiaryName: string }

const WIZARD = ['پرونده', 'تعهد', 'علیه', 'شرح'];

/**
 * «ثبت اختلاف» by staff in four short steps (a call, a site visit, a letter): case → obligation → against whom → how it came and what happened.
 * The server checks disputes.write and that the obligation is open to a dispute; the new dispute opens on its own page.
 */
function NewDispute(props: { open: boolean; onClose: () => void }) {
  const list = useLoad(() => (props.open ? get<Candidate[]>('disputes.candidates') : Promise.resolve([] as Candidate[])), [props.open]);
  const [step, setStep] = useState(0);
  const f = useForm({ caseId: '', obligationId: '', againstPartyId: '', channel: 'phone', summary: '' });
  const rows = list.data ?? [];
  const cases = [...new Map(rows.map((r) => [r.caseId, r])).values()];
  const obls = rows.filter((r) => String(r.caseId) === f.values.caseId);
  const o = rows.find((r) => String(r.id) === f.values.obligationId);
  const ready = [!!f.values.caseId, !!o, !!f.values.againstPartyId, f.values.summary.trim().length >= 5];
  const close = () => { setStep(0); f.reset(); props.onClose(); };
  const card = (on: boolean) => `press block w-full rounded-ctl border p-3 text-start ${on ? 'border-brand bg-brand-soft' : 'border-line bg-surface'}`;
  return (
    <Dialog open={props.open} onClose={close} title="ثبت اختلاف">
      <ol className="mb-3 flex gap-1" aria-label="گام‌ها">
        {WIZARD.map((w, i) => <li key={w} aria-current={i === step ? 'step' : undefined} className={`flex-1 rounded-full py-1 text-center text-xs font-bold ${i === step ? 'bg-brand text-on-brand' : i < step ? 'bg-brand-soft text-brand' : 'bg-sunken text-muted'}`}>{w}</li>)}
      </ol>
      {list.error && <ErrorBox message={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Skeleton />}
      {list.data && rows.length === 0 && <Empty icon="disputes" title="تعهد بازی نیست" text="اختلاف روی تعهدِ یک پرونده جاری ثبت می‌شود." />}
      {list.data && rows.length > 0 && (
        <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
          const r = await post<{ id: number }>('disputes.open', { id: Number(v.obligationId) }, { summary: v.summary, againstPartyId: Number(v.againstPartyId), channel: v.channel }, key);
          close(); navigate(`/disputes/${r.id}`);
        })}>
          {step === 0 && <Field label="پرونده"><Select value={f.values.caseId} placeholder={UI_LABEL.choose} onChange={(v) => { f.set('caseId', v); f.set('obligationId', ''); f.set('againstPartyId', ''); }}
            options={cases.map((c) => ({ value: String(c.caseId), label: `${c.caseNumber} · ${c.caseTitle}` }))} /></Field>}
          {step === 1 && (
            <div role="radiogroup" aria-label="تعهد" className="max-h-[50vh] space-y-2 overflow-y-auto">
              {obls.map((x) => (
                <button key={x.id} type="button" role="radio" aria-checked={String(x.id) === f.values.obligationId} className={card(String(x.id) === f.values.obligationId)}
                  onClick={() => { f.set('obligationId', String(x.id)); f.set('againstPartyId', String(x.obligorPartyId)); }}>
                  <span className="block font-medium">{x.title}</span>
                  <span className="block text-xs text-muted">{x.obligorName} ← {x.beneficiaryName} · مهلت {showDay(x.dueDay)}</span>
                  {x.valueRials > 0 && <span className="block text-sm"><Money rials={x.valueRials} /></span>}
                </button>
              ))}
            </div>
          )}
          {step === 2 && o && (
            <div role="radiogroup" aria-label="علیه" className="grid grid-cols-2 gap-2">
              {[{ id: o.obligorPartyId, name: o.obligorName, note: 'متعهد' }, { id: o.beneficiaryPartyId, name: o.beneficiaryName, note: 'گیرنده' }].map((p) => (
                <button key={p.id} type="button" role="radio" aria-checked={String(p.id) === f.values.againstPartyId} className={card(String(p.id) === f.values.againstPartyId)} onClick={() => f.set('againstPartyId', String(p.id))}>
                  <span className="block font-medium">{p.name}</span><span className="block text-xs text-muted">{p.note}</span>
                </button>
              ))}
            </div>
          )}
          {step === 3 && <>
            <Field label="خبر از چه راهی رسید"><Select value={f.values.channel} onChange={(v) => f.set('channel', v)} options={Object.entries(DISPUTE_CHANNEL_LABEL).filter(([k]) => k !== 'portal').map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="چه شده" error={f.errors.summary}><Textarea value={f.values.summary} onChange={(v) => f.set('summary', v)} rows={4} /></Field>
            <p className="text-xs text-muted">با ثبت، تعهد متوقف می‌شود و اخطار رسمی برای طرف می‌رود.</p>
          </>}
          <FormError message={f.errors.form ?? f.errors.againstPartyId ?? f.errors.channel} />
          <div className="flex gap-2">
            {step < 3 ? <Button onClick={() => setStep(step + 1)} disabled={!ready[step]}>بعدی</Button> : <Button type="submit" busy={f.busy} disabled={!ready[3]}>ثبت و فرستادن اخطار</Button>}
            {step > 0 ? <Button variant="secondary" onClick={() => setStep(step - 1)}>{UI_LABEL.back}</Button> : <Button variant="secondary" onClick={close}>{UI_LABEL.close}</Button>}
          </div>
          {!ready[step] && <p className="text-xs text-muted">{['پرونده را انتخاب کنید.', 'تعهد را انتخاب کنید.', 'یک طرف را انتخاب کنید.', 'شرح را دست‌کم در یک جمله بنویسید.'][step]}</p>}
        </form>
      )}
    </Dialog>
  );
}

export function DisputeShow(props: { id: number }) {
  const q = usePageData<Dispute>();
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
      <PageHeader title={`اختلاف ${d.id.toLocaleString('fa-IR')}`}
        actions={<><Link to={`/cases/${d.caseId}?tab=obligations`} className="flex min-h-11 items-center gap-1 text-sm text-brand"><Icon of="cases" size="badge" /><bdi className="num">{d.caseNumber}</bdi></Link>{d.canWrite && <a className="flex min-h-11 items-center text-sm text-brand" href={href('disputes.bundle', { id: d.id })} target="_blank" rel="noopener" aria-label="بسته مدارک برای کارشناس یا داور">بسته مدارک</a>}</>} />
      <ol className="flex gap-1 overflow-x-auto text-xs" aria-label="گام‌های اختلاف">
        {[1, 2, 3, 4, 5].map((s) => <li key={s} className={`whitespace-nowrap rounded-full px-3 py-1 ${s < d.step || !open ? 'bg-ok-soft text-ok' : s === d.step ? 'bg-brand text-on-brand' : 'bg-sunken text-muted'}`}>{s.toLocaleString('fa-IR')}. {DISPUTE_STEP_LABEL[s]}</li>)}
      </ol>
      <Card>
        <p className="font-medium">{d.summary}</p>
        <MetaRow className="mt-2 text-sm" items={[
          { icon: 'parties', label: 'از ← علیه', text: <>{d.raisedByName ? `${d.raisedByName} ← ` : ''}{d.againstName}</> },
          open && { icon: 'due', label: 'مهلت گام', text: showDay(d.stepDueDay) },
          { icon: 'locked', label: 'ارزش معلق', text: <Money rials={d.suspendedRials} /> },
          d.breachCount > 1 && { icon: 'warning', text: `${d.breachCount.toLocaleString('fa-IR')} تخلف` },
        ]} />
        {d.outcome && <p className="mt-2"><StatusPill status="done" label={DISPUTE_OUTCOME_LABEL[d.outcome]} /></p>}
        {d.obligation && <p className="mt-2 text-sm text-muted">{d.obligation.title} · {d.obligation.obligorName} ← {d.obligation.beneficiaryName} · <Money rials={d.obligation.valueRials} /></p>}
        {d.canWrite && (
          <div className="mt-3 flex flex-wrap gap-2">
            {open && d.step < 5 && <Button variant="secondary" onClick={() => setMode('escalate')}>گام بعد</Button>}
            {open && <Button variant="secondary" onClick={() => setMode('breach')}>تخلف تکراری</Button>}
            {open && <Button onClick={() => setMode('resolve')}>ثبت نتیجه</Button>}
            {d.status === 'resolved' && <Button busy={busy} onClick={closeIt}>بستن اختلاف</Button>}
          </div>
        )}
      </Card>
      {mode === 'escalate' && <NoteForm title="گام بعد" action="escalate" id={d.id} onDone={() => { setMode(null); q.reload(); }} onCancel={() => setMode(null)} />}
      {mode === 'breach' && <NoteForm title="تخلف تکراری (یک گام جلو)" action="breach" id={d.id} onDone={() => { setMode(null); q.reload(); }} onCancel={() => setMode(null)} />}
      {mode === 'resolve' && <ResolveForm d={d} onDone={() => { setMode(null); q.reload(); }} onCancel={() => setMode(null)} />}
      <Card title="سابقه">
        <ul className="space-y-2 text-sm">{d.events.map((e, i) => <li key={i}><MetaRow items={[{ icon: 'when', text: showInstant(e.at) }, !!e.byName && { icon: 'person', text: e.byName }]} />{e.text}</li>)}</ul>
      </Card>
    </div>
  );
}

function NoteForm(props: { title: string; action: 'escalate' | 'breach'; id: number; onDone: () => void; onCancel: () => void }) {
  const f = useForm({ note: '' });
  return (
    <Card title={props.title}>
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post(props.action === 'escalate' ? 'disputes.escalate' : 'disputes.breach', { id: props.id }, v, key); props.onDone(); })}>
        <Field label="شرح" error={f.errors.note}><Textarea value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onCancel}>{UI_LABEL.close}</Button></div>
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
    <Card title="نتیجه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('disputes.resolve', { id: props.d.id }, { outcome: v.outcome, note: v.note, faultPartyId: Number(v.faultPartyId), newDueDay: v.newDueDay || undefined, correctiveTitle: v.correctiveTitle || undefined, compensationRials: v.compensationRials ?? undefined, replacementPartyId: v.replacementPartyId ? Number(v.replacementPartyId) : undefined }, key);
        props.onDone();
      })}>
        <Field label="نتیجه"><Select value={out} onChange={(v) => f.set('outcome', v)} options={Object.entries(DISPUTE_OUTCOME_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        {o && <Field label="مقصر" error={f.errors.faultPartyId}><Select value={f.values.faultPartyId} onChange={(v) => f.set('faultPartyId', v)} options={[{ value: String(o.obligorPartyId), label: o.obligorName }, { value: String(o.beneficiaryPartyId), label: o.beneficiaryName }]} /></Field>}
        {(out === 'settlement' || out === 'compensation' || out === 'replacement') && <Field label="مهلت تازه" hint="خالی = دو هفته" error={f.errors.newDueDay}><DateField optional value={f.values.newDueDay} onChange={(v) => f.set('newDueDay', v)} /></Field>}
        {out === 'settlement' && <Field label="کار اصلاحی (اختیاری)"><Input value={f.values.correctiveTitle} onChange={(v) => f.set('correctiveTitle', v)} placeholder="تعویض پمپ معیوب" /></Field>}
        {out === 'compensation' && <Field label="مبلغ جبران" error={f.errors.compensationRials}><MoneyInput rials={f.values.compensationRials} onChange={(v) => f.set('compensationRials', v)} /></Field>}
        {out === 'replacement' && <Field label="تأمین‌کننده جایگزین" error={f.errors.replacementPartyId}><Select value={f.values.replacementPartyId} onChange={(v) => f.set('replacementPartyId', v)} placeholder={UI_LABEL.choose} options={(parties.data ?? []).filter((p) => (p.roles.includes('supplier') || p.roles.includes('service_provider')) && p.id !== props.d.againstPartyId).map((p) => ({ value: String(p.id), label: p.name }))} /></Field>}
        {out === 'termination' && <p className="flex items-start gap-1 rounded-ctl bg-bad-soft p-2 text-sm text-bad"><Icon of="warning" size="badge" />سهم کسب‌نشده برمی‌گردد، ضمانت مقصر ضبط و پرونده فسخ می‌شود.</p>}
        <Field label="توافق یا رأی" error={f.errors.note}><Textarea value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
        <FormError message={f.errors.form ?? f.errors.outcome} />
        <div className="flex gap-2"><Button type="submit" variant={out === 'termination' ? 'danger' : 'primary'} busy={f.busy}>ثبت نتیجه</Button><Button variant="secondary" onClick={props.onCancel}>{UI_LABEL.close}</Button></div>
      </form>
    </Card>
  );
}


