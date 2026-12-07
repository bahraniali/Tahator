/**
 * One case: where it stands, what must happen now, and the tabs for the deal, the contract, the obligations and the files.
 *
 * Rules: the current stage's tasks come first with one-tap actions; the gate's reasons are always shown beside «مرحله بعد»;
 * a done task can be undone from the toast for ten minutes; blocking and skipping ask for a reason inline.
 * Never: shows tasks of other stages as actionable; hides why the case cannot move on.
 */
import { useState, type ReactNode } from 'react';
import { get, post } from '../lib/api.ts';
import { Link, useQuery, navigate } from '../lib/router.tsx';
import { Badge, Button, Card, Dialog, ErrorBox, Field, FormError, Input, PageHeader, Select, Skeleton, Tabs, Textarea, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { SIDE_LABEL, STAFF_ROLE_LABEL, TASK_STATE_LABEL } from '../../../shared/glossary.ts';
import { showDay, showInstant } from '../../../shared/time.ts';
import { Files } from '../Components/Files.tsx';
import { DealPanel } from './case/DealPanel.tsx';
import { ContractPanel } from './case/ContractPanel.tsx';
import { ObligationsPanel } from './case/ObligationsPanel.tsx';
import { RfqPanel } from './case/RfqPanel.tsx';

export interface Task { id: number; stageKey: string; key: string; title: string; role: string; mandatory: boolean; needsReview: boolean; state: string; blockedReason: string | null; blockedUntil: string | null; skipReason: string | null; dueDay: string | null; doneAt: string | null }
export interface CaseData {
  id: number; number: string; kind: string; barterType: string | null; title: string; status: string; statusReason: string | null; stageKey: string; stageName: string;
  onHold: boolean; onHoldReason: string | null; disputed: boolean; parentCaseId: number | null;
  stages: { key: string; name: string; backAllowed: boolean }[]; tasks: Task[]; history: Task[]; gate: string[];
  parties: { partyId: number; name: string; side: string }[]; children: { id: number; number: string; title: string; stageKey: string }[];
  events: { kind: string; text: string; at: string }[]; canWrite: boolean;
}

const STATE_TONE: Record<string, 'neutral' | 'ok' | 'warn' | 'bad' | 'brand'> = { todo: 'neutral', doing: 'brand', review: 'warn', done: 'ok', blocked: 'bad', skipped: 'neutral' };

export function CaseShow(props: { id: number }) {
  const q = useLoad(() => get<CaseData>('cases.show', { id: props.id }), [props.id]);
  const tab = useQuery('tab') ?? 'tasks';
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const c = q.data;
  const isPurchase = c.kind === 'purchase';
  const setTab = (k: string) => navigate(`/cases/${c.id}?tab=${k}`, true);
  const tabs = [
    { key: 'tasks', label: 'کارهای این مرحله', count: c.tasks.filter((t) => t.state !== 'done' && t.state !== 'skipped').length },
    ...(isPurchase ? [{ key: 'rfq', label: 'استعلام و پیشنهادها' }] : []),
    { key: 'deal', label: isPurchase ? 'معامله خرید' : 'ساختار معامله' },
    { key: 'contract', label: 'قرارداد' },
    { key: 'obligations', label: 'تعهدات و تحویل' },
    { key: 'parties', label: 'طرف‌ها و فایل‌ها' },
    { key: 'history', label: 'سابقه' },
  ];
  let body: ReactNode;
  if (tab === 'deal') body = <DealPanel c={c} onChange={q.reload} />;
  else if (tab === 'contract') body = <ContractPanel c={c} onChange={q.reload} />;
  else if (tab === 'obligations') body = <ObligationsPanel c={c} onChange={q.reload} />;
  else if (tab === 'rfq') body = <RfqPanel c={c} onChange={q.reload} />;
  else if (tab === 'parties') body = <PartiesTab c={c} onChange={q.reload} />;
  else if (tab === 'history') body = <HistoryTab c={c} />;
  else body = <TasksTab c={c} onChange={q.reload} />;

  return (
    <div>
      <PageHeader title={c.title} subtitle={`${c.number} · ${isPurchase ? 'خرید نقدی' : 'تهاتر'} · مرحله: ${c.stageName}`}
        actions={<Link to={isPurchase ? '/board/purchase' : '/board/barter'} className="text-sm text-brand">بازگشت به تخته</Link>} />
      <div className="mb-3 flex flex-wrap gap-1">
        {c.status !== 'active' && <Badge tone={c.status === 'closed' ? 'ok' : 'bad'}>{c.status === 'closed' ? 'بسته شد' : c.status === 'rejected' ? 'رد شد' : 'فسخ شد'}{c.statusReason ? `: ${c.statusReason}` : ''}</Badge>}
        {c.onHold && <Badge tone="warn">در انتظار: {c.onHoldReason}</Badge>}
        {c.disputed && <Badge tone="bad">در اختلاف</Badge>}
        {c.parentCaseId && <Link to={`/cases/${c.parentCaseId}`}><Badge tone="brand">زیرپرونده؛ رفتن به پرونده مادر</Badge></Link>}
      </div>
      <Stepper c={c} />
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      {body}
    </div>
  );
}

function Stepper(props: { c: CaseData }) {
  const idx = props.c.stages.findIndex((s) => s.key === props.c.stageKey);
  return (
    <ol className="mb-4 flex gap-1 overflow-x-auto pb-1 text-xs" aria-label="مرحله‌ها">
      {props.c.stages.map((s, i) => (
        <li key={s.key} aria-current={i === idx ? 'step' : undefined}
          className={`whitespace-nowrap rounded-full px-3 py-1 ${i < idx || props.c.status === 'closed' ? 'bg-ok-soft text-ok' : i === idx ? 'bg-brand text-on-brand' : 'bg-sunken text-muted'}`}>
          {(i + 1).toLocaleString('fa-IR')}. {s.name}
        </li>
      ))}
    </ol>
  );
}

function TasksTab(props: { c: CaseData; onChange: () => void }) {
  const { c } = props;
  const me = useMe();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [back, setBack] = useState(false);
  const [hold, setHold] = useState(false);
  const [exit, setExit] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  const active = c.status === 'active';
  const advance = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await post<{ stage: string }>('cases.advance', { id: c.id }, {});
      toast({ tone: 'ok', text: r.stage === 'closed' ? 'پرونده بسته شد.' : 'پرونده به مرحله بعد رفت.' });
      props.onChange();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const resume = async () => { await post('cases.hold', { id: c.id }, { hold: false }); props.onChange(); };
  const backTargets = c.stages.filter((s) => s.backAllowed);
  return (
    <div className="space-y-4">
      <ul className="space-y-2">
        {c.tasks.map((t) => <TaskRow key={t.id} t={t} active={active} onChange={props.onChange} />)}
      </ul>
      {active && c.canWrite && (
        <Card>
          {c.gate.length > 0 ? (
            <div className="mb-3 rounded-lg bg-warn-soft p-3 text-sm text-warn">
              <p className="font-medium">پیش از رفتن به مرحله بعد:</p>
              <ul className="mt-1 list-inside list-disc">{c.gate.map((g, i) => <li key={i}>{g}</li>)}</ul>
            </div>
          ) : <p className="mb-3 text-sm text-ok">همه شرط‌های این مرحله کامل است.</p>}
          {err && <FormError message={err} />}
          <div className="flex flex-wrap gap-2">
            <Button onClick={advance} busy={busy} disabled={c.gate.length > 0} title={c.gate.length ? 'اول موارد بالا را کامل کنید' : undefined}>مرحله بعد</Button>
            {backTargets.length > 0 && <Button variant="secondary" onClick={() => setBack(true)}>برگشت برای اصلاح</Button>}
            {c.onHold ? <Button variant="secondary" onClick={resume}>ادامه پرونده</Button> : <Button variant="secondary" onClick={() => setHold(true)}>در انتظار کسی</Button>}
            {c.kind !== 'purchase' && <Button variant="ghost" onClick={() => setTypeOpen(true)}>{c.barterType ? 'تغییر نوع تهاتر' : 'تعیین نوع تهاتر'}</Button>}
            <Button variant="ghost" onClick={() => setExit(true)}>رد یا فسخ</Button>
          </div>
        </Card>
      )}
      {!active && <p className="text-sm text-muted">این پرونده دیگر فعال نیست؛ فقط خواندنی است.</p>}
      {me && <ReasonDialog open={back} onClose={() => setBack(false)} title="برگشت به مرحله قبل" choices={backTargets.map((s) => ({ value: s.key, label: s.name }))}
        submit={async (v, key) => { await post('cases.back', { id: c.id }, { toStage: v.choice, reason: v.reason }, key); setBack(false); props.onChange(); }} />}
      <ReasonDialog open={hold} onClose={() => setHold(false)} title="منتظر چه کسی یا چه چیزی هستید؟" withUntil
        submit={async (v, key) => { await post('cases.hold', { id: c.id }, { hold: true, reason: v.reason, until: v.until || undefined }, key); setHold(false); props.onChange(); }} />
      <ReasonDialog open={exit} onClose={() => setExit(false)} title="رد یا فسخ پرونده" choices={[{ value: 'rejected', label: 'رد (پیش از قرارداد)' }, { value: 'cancelled', label: 'فسخ (پس از قرارداد)' }]}
        submit={async (v, key) => { await post('cases.exit', { id: c.id }, { status: v.choice, reason: v.reason }, key); setExit(false); props.onChange(); }} />
      <TypeDialog open={typeOpen} onClose={() => setTypeOpen(false)} c={c} onDone={props.onChange} />
    </div>
  );
}

function TaskRow(props: { t: Task; active: boolean; onChange: () => void }) {
  const { t } = props;
  const me = useMe();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ask, setAsk] = useState<'blocked' | 'skipped' | null>(null);
  const mine = me.roles.includes('admin') || me.roles.includes(t.role);
  const go = async (state: string, extra: Record<string, string> = {}) => {
    setBusy(true); setErr(null);
    try {
      await post('tasks.state', { id: t.id }, { state, ...extra });
      if (state === 'done') toast({ tone: 'ok', text: `«${t.title}» انجام شد.`, undo: async () => { await post('tasks.state', { id: t.id }, { state: 'doing' }); props.onChange(); } });
      setAsk(null);
      props.onChange();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const can = props.active && mine;
  return (
    <li className="rounded-card border border-line bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className={`font-medium ${t.state === 'done' || t.state === 'skipped' ? 'text-muted line-through' : ''}`}>{t.title}</p>
          <p className="mt-0.5 text-xs text-muted">
            {STAFF_ROLE_LABEL[t.role] ?? t.role}{t.mandatory ? ' · اجباری' : ' · اختیاری'}{t.needsReview ? ' · با بازبینی نفر دوم' : ''}{t.dueDay ? ` · مهلت ${showDay(t.dueDay)}` : ''}
          </p>
          {t.blockedReason && <p className="mt-1 text-sm text-bad">منتظر: {t.blockedReason}</p>}
          {t.skipReason && <p className="mt-1 text-sm text-muted">نامرتبط: {t.skipReason}</p>}
        </div>
        <Badge tone={STATE_TONE[t.state]}>{TASK_STATE_LABEL[t.state]}</Badge>
      </div>
      {can && (
        <div className="mt-2 flex flex-wrap gap-2">
          {t.state === 'todo' && <Button variant="secondary" busy={busy} onClick={() => go('doing')}>شروع می‌کنم</Button>}
          {(t.state === 'todo' || t.state === 'doing') && (t.needsReview
            ? <Button busy={busy} onClick={() => go('review')}>انجام دادم؛ بفرست برای بازبینی</Button>
            : <Button busy={busy} onClick={() => go('done')}>انجام شد</Button>)}
          {t.state === 'review' && <Button busy={busy} onClick={() => go('done')}>بازبینی کردم؛ درست است</Button>}
          {t.state === 'review' && <Button variant="secondary" busy={busy} onClick={() => go('doing')}>برگشت برای اصلاح</Button>}
          {t.state === 'blocked' && <Button variant="secondary" busy={busy} onClick={() => go('doing')}>مانع برطرف شد</Button>}
          {t.state === 'skipped' && <Button variant="secondary" busy={busy} onClick={() => go('todo')}>برگرداندن</Button>}
          {(t.state === 'todo' || t.state === 'doing') && <Button variant="ghost" onClick={() => setAsk('blocked')}>منتظر کسی هستم</Button>}
          {(t.state === 'todo' || t.state === 'doing') && !t.mandatory && <Button variant="ghost" onClick={() => setAsk('skipped')}>به این پرونده ربطی ندارد</Button>}
        </div>
      )}
      {ask && <InlineReason label={ask === 'blocked' ? 'منتظر چه کسی یا چه چیزی هستید؟' : 'چرا به این پرونده ربطی ندارد؟'} busy={busy} onCancel={() => setAsk(null)} onSubmit={(reason) => go(ask, { reason })} />}
      {err && <p className="mt-2 text-sm text-bad" role="alert">{err}</p>}
    </li>
  );
}

function InlineReason(props: { label: string; busy: boolean; onCancel: () => void; onSubmit: (reason: string) => void }) {
  const [v, setV] = useState('');
  return (
    <div className="mt-2 space-y-2 rounded-lg bg-sunken p-2">
      <Field label={props.label}><Input value={v} onChange={setV} /></Field>
      <div className="flex gap-2">
        <Button busy={props.busy} onClick={() => props.onSubmit(v)}>ثبت</Button>
        <Button variant="secondary" onClick={props.onCancel}>بستن</Button>
      </div>
    </div>
  );
}

function ReasonDialog(props: { open: boolean; onClose: () => void; title: string; choices?: { value: string; label: string }[]; withUntil?: boolean; submit: (v: { choice: string; reason: string; until: string }, key: string) => Promise<void> }) {
  const f = useForm({ choice: props.choices?.[0]?.value ?? '', reason: '', until: '' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title={props.title}>
      <form onSubmit={f.submit(props.submit)} className="space-y-3">
        {props.choices && <Field label="انتخاب" error={f.errors.toStage ?? f.errors.status}><Select value={f.values.choice || props.choices[0]?.value || ''} onChange={(v) => f.set('choice', v)} options={props.choices} /></Field>}
        <Field label="دلیل" error={f.errors.reason}><Textarea value={f.values.reason} onChange={(v) => f.set('reason', v)} /></Field>
        {props.withUntil && <Field label="تا چه روزی (اختیاری، به میلادی ۲۰۲۶-۱۲-۲۰)" hint="اگر روز معلومی دارد بنویسید تا یادآوری شود."><Input value={f.values.until} onChange={(v) => f.set('until', v)} dir="ltr" placeholder="2026-12-20" /></Field>}
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}

function TypeDialog(props: { open: boolean; onClose: () => void; c: CaseData; onDone: () => void }) {
  const me = useMe();
  const f = useForm({ barterType: props.c.barterType ?? '' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="نوع تهاتر">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('cases.type', { id: props.c.id }, v, key); props.onClose(); props.onDone(); })}>
        <Field label="نوع" error={f.errors.barterType} hint="کارهای مخصوص این نوع (مثلاً برنامه پرداخت نقدی یا برنامه خدمات) به مرحله‌ها اضافه می‌شود.">
          <Select value={f.values.barterType} onChange={(v) => f.set('barterType', v)} placeholder="انتخاب کنید" options={me.barterTypes.map((t) => ({ value: t.key, label: t.label }))} />
        </Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت</Button><Button variant="secondary" onClick={props.onClose}>بستن</Button></div>
      </form>
    </Dialog>
  );
}

function PartiesTab(props: { c: CaseData; onChange: () => void }) {
  const { c } = props;
  const me = useMe();
  const parties = useLoad(() => get<{ id: number; name: string }[]>('parties.list'));
  const f = useForm({ partyId: '', side: 'supplier' });
  const add = f.submit(async (v, key) => { await post('cases.addParty', { id: c.id }, { partyId: Number(v.partyId), side: v.side }, key); f.reset(); props.onChange(); });
  return (
    <div className="space-y-4">
      <Card title="طرف‌های پرونده">
        <ul className="divide-y divide-line">
          {c.parties.map((p) => (
            <li key={`${p.partyId}-${p.side}`} className="flex items-center justify-between py-2">
              <Link to={`/parties/${p.partyId}`} className="text-brand">{p.name}</Link>
              <Badge>{SIDE_LABEL[p.side] ?? p.side}</Badge>
            </li>
          ))}
        </ul>
        {c.status === 'active' && can(me, 'cases.write') && (
          <form onSubmit={add} className="mt-3 grid gap-2 md:grid-cols-[1fr_12rem_auto] md:items-end">
            <Field label="افزودن طرف" error={f.errors.partyId}>
              <Select value={f.values.partyId} onChange={(v) => f.set('partyId', v)} placeholder="انتخاب کنید" options={(parties.data ?? []).map((p) => ({ value: String(p.id), label: p.name }))} />
            </Field>
            <Field label="نقش در پرونده" error={f.errors.side}>
              <Select value={f.values.side} onChange={(v) => f.set('side', v)} options={Object.entries(SIDE_LABEL).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Button type="submit" busy={f.busy}>افزودن</Button>
            <FormError message={f.errors.form} />
          </form>
        )}
      </Card>
      {c.children.length > 0 && (
        <Card title="زیرپرونده‌ها (هر تأمین‌کننده یک زیرپرونده)">
          <ul className="space-y-1">{c.children.map((ch) => <li key={ch.id}><Link to={`/cases/${ch.id}`} className="text-brand">{ch.number} — {ch.title}</Link></li>)}</ul>
        </Card>
      )}
      <Files ownerType="case" ownerId={c.id} />
    </div>
  );
}

function HistoryTab(props: { c: CaseData }) {
  return (
    <div className="space-y-4">
      <Card title="رویدادها">
        <ul className="space-y-2 text-sm">
          {props.c.events.map((e, i) => <li key={i} className="flex flex-wrap justify-between gap-2"><span>{e.text}</span><span className="text-xs text-muted">{showInstant(e.at)}</span></li>)}
        </ul>
      </Card>
      {props.c.history.length > 0 && (
        <Card title="کارهای مرحله‌های دیگر">
          <ul className="space-y-1 text-sm">
            {props.c.history.map((t) => <li key={t.id} className="flex justify-between gap-2"><span>{t.title}</span><Badge tone={STATE_TONE[t.state]}>{TASK_STATE_LABEL[t.state]}</Badge></li>)}
          </ul>
        </Card>
      )}
    </div>
  );
}
