/**
 * One case: its phase (درخواست، ارزیابی، توافق، پایش), what must happen now, the request's need cards and experts,
 * and the tabs for the deal, the contract, the obligations and the files.
 *
 * Rules: the current stage's tasks and the case's own tasks are one list; a task the system finishes shows what finishes it, not a button;
 * a note task is finished with a written note; the gate's reasons are always shown beside «مرحله بعد»;
 * a tab of a later phase stays closed and says when it opens (the server refuses that work too);
 * a done task can be undone from the toast for ten minutes; blocking and skipping ask for a reason inline.
 * Never: shows tasks of other stages as actionable; hides why the case cannot move on.
 */
import { useState, type ReactNode } from 'react';
import { post } from '../lib/api.ts';
import { Link, useQuery, navigate } from '../lib/router.tsx';
import { Badge, Button, Card, DateField, Dialog, Empty, ErrorBox, Field, FormError, MetaRow, Money, PageHeader, Select, Skeleton, StatusPill, Tabs, Textarea, useForm, useToast } from '../Components/ui.tsx';
import { emptyNeed, ExpertsPicker, needBody, NeedFields } from '../Components/RequestParts.tsx';
import { can, useMe } from '../main.tsx';
import { BOARD_KIND_LABEL, CASE_STATUS_LABEL, NAV_LABEL, NEED_AGAINST_LABEL, NEED_MODE_LABEL, NEED_STATUS_LABEL, SIDE_LABEL, STAFF_ROLE_LABEL, STATUS_LABEL, TASK_STATE_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { TodoForm, TodoList } from '../Components/Todos.tsx';
import { Icon } from '../lib/icons.tsx';
import { InlineReason } from '../Components/InlineReason.tsx';
import { MandateCard } from '../Components/Mandate.tsx';
import { showDay, showInstant } from '../../../shared/time.ts';
import { Files } from '../Components/Files.tsx';
import { DealPanel } from './case/DealPanel.tsx';
import { ContractPanel } from './case/ContractPanel.tsx';
import { ObligationsPanel } from './case/ObligationsPanel.tsx';
import { RfqPanel } from './case/RfqPanel.tsx';
import { ProformaPanel } from './case/ProformaPanel.tsx';
import { usePageData } from '../lib/page.ts';
import { PartyPicker, ProjectPicker } from '../Components/QuickCreate.tsx';

export interface Task {
  id: number; stageKey: string; key: string; title: string; role: string; mandatory: boolean; needsReview: boolean; state: string; blockedReason: string | null; blockedUntil: string | null;
  skipReason: string | null; note: string | null; dueDay: string | null; doneAt: string | null; auto: string | null; noteRequired: boolean;
}
export interface Need { id: number; title: string; categoryId: number | null; categoryName: string | null; mode: string; against: string | null; quantity: string | null; estValueRials: number | null; note: string | null; status: string; statusReason: string | null; rfqId: number | null; awardedQuoteId: number | null; winnerName: string | null; winnerPartyId: number | null; dealCaseId: number | null }
type TabKey = 'needs' | 'rfq' | 'proforma' | 'deal' | 'contract' | 'obligations';
export interface CaseData {
  id: number; number: string; kind: string; barterType: string | null; title: string; status: string; statusReason: string | null; stageKey: string; stageName: string; phase: string;
  onHold: boolean; onHoldReason: string | null; disputed: boolean; parentCaseId: number | null; project: { id: number; name: string } | null;
  stages: { key: string; name: string; phase: string; backAllowed: boolean }[];
  phases: { key: string; name: string; state: 'done' | 'current' | 'todo'; steps: { key: string; name: string; state: 'done' | 'current' | 'todo' }[] }[];
  tabs: Record<TabKey, boolean>; needs: Need[]; experts: { userId: number; name: string }[];
  tasks: Task[]; history: Task[]; gate: string[];
  parties: { partyId: number; name: string; side: string }[]; children: { id: number; number: string; title: string; stageKey: string }[];
  events: { kind: string; text: string; at: string }[]; canWrite: boolean;
}

const STATE_TONE: Record<string, 'neutral' | 'ok' | 'warn' | 'bad' | 'brand'> = { todo: 'neutral', doing: 'brand', review: 'warn', done: 'ok', blocked: 'bad', skipped: 'neutral' };

export function CaseShow(props: { id: number }) {
  const q = usePageData<CaseData>();
  const tab = useQuery('tab') ?? 'tasks';
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const c = q.data;
  const isPurchase = c.kind === 'purchase';
  const setTab = (k: string) => navigate(`/cases/${c.id}?tab=${k}`, true);
  const tabs = [
    { key: 'tasks', label: 'کارها', count: c.tasks.filter((t) => t.state !== 'done' && t.state !== 'skipped').length },
    { key: 'needs', label: 'نیازها', count: c.needs.filter((n) => n.status === 'open').length },
    ...(isPurchase || c.kind === 'barter' ? [{ key: 'rfq', label: 'استعلام' }] : []),
    { key: 'proforma', label: 'پیش‌فاکتور' },
    { key: 'deal', label: 'معامله' },
    { key: 'contract', label: 'قرارداد' },
    { key: 'obligations', label: 'تعهدها' },
    { key: 'parties', label: 'طرف‌ها و فایل' },
    { key: 'history', label: 'سابقه' },
  ].map((t) => (t.key in c.tabs && !c.tabs[t.key as TabKey] ? { ...t, label: `${t.label} (بسته)` } : t));
  let body: ReactNode;
  if (tab in c.tabs && !c.tabs[tab as TabKey]) body = <LockedTab c={c} tab={tab as TabKey} />;
  else if (tab === 'needs') body = <NeedsTab c={c} onChange={q.reload} />;
  else if (tab === 'deal') body = <DealPanel c={c} onChange={q.reload} />;
  else if (tab === 'contract') body = <ContractPanel c={c} onChange={q.reload} />;
  else if (tab === 'obligations') body = <ObligationsPanel c={c} onChange={q.reload} />;
  else if (tab === 'proforma') body = <ProformaPanel c={c} onChange={q.reload} />;
  else if (tab === 'rfq') body = <RfqPanel c={c} onChange={q.reload} />;
  else if (tab === 'parties') body = <PartiesTab c={c} onChange={q.reload} />;
  else if (tab === 'history') body = <HistoryTab c={c} />;
  else body = <TasksTab c={c} onChange={q.reload} />;

  return (
    <div>
      <PageHeader title={c.title}
        actions={<Link to={isPurchase ? '/board/purchase' : '/board/barter'} className="flex min-h-11 items-center gap-1 text-sm text-brand"><Icon of="cases" size="badge" />{NAV_LABEL.cases}</Link>} />
      <MetaRow className="-mt-2 mb-3" items={[
        { icon: 'regNo', label: 'شماره', text: <bdi className="num">{c.number}</bdi> }, { icon: 'category', text: BOARD_KIND_LABEL[isPurchase ? 'purchase' : 'barter'] },
        !!c.project && { icon: 'projects', label: 'پروژه', text: <Link to={`/projects/${c.project.id}`} className="text-brand">{c.project.name}</Link> },
      ]} />
      <Experts c={c} onChange={q.reload} />
      <div className="mb-3 flex flex-wrap gap-1">
        {c.status !== 'active' && <StatusPill status={c.status === 'closed' ? 'done' : 'rejected'} label={`${CASE_STATUS_LABEL[c.status] ?? c.status}${c.statusReason ? `: ${c.statusReason}` : ''}`} />}
        {c.onHold && <StatusPill status="onHold" label={`${STATUS_LABEL.onHold}: ${c.onHoldReason ?? ''}`} />}
        {c.disputed && <StatusPill status="disputes" />}
        {c.parentCaseId && <Link to={`/cases/${c.parentCaseId}`}><Badge tone="brand">پرونده مادر</Badge></Link>}
      </div>
      <Stepper c={c} />
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      {body}
    </div>
  );
}

/** Four phases in one row; under it, the steps of the current phase. */
function Stepper(props: { c: CaseData }) {
  const cur = props.c.phases.find((p) => p.state === 'current');
  return (
    <div className="mb-4">
      <ol className="grid gap-1 text-xs" style={{ gridTemplateColumns: `repeat(${props.c.phases.length}, minmax(0, 1fr))` }} aria-label="مرحله‌ها">
        {props.c.phases.map((p, i) => (
          <li key={p.key} aria-current={p.state === 'current' ? 'step' : undefined}
            className={`flex min-h-9 items-center justify-center gap-1 rounded-full px-2 text-center ${p.state === 'done' ? 'bg-ok-soft text-ok' : p.state === 'current' ? 'bg-brand font-semibold text-on-brand' : 'bg-sunken text-muted'}`}>
            {p.state === 'done' && <Icon of="done" size="badge" />}{(i + 1).toLocaleString('fa-IR')}. {p.name}
          </li>
        ))}
      </ol>
      {cur && cur.steps.length > 1 && (
        <p className="mt-2 text-xs text-muted">
          گام‌های «{cur.name}»: {cur.steps.map((s, i) => <span key={s.key} className={s.state === 'current' ? 'font-semibold text-ink' : s.state === 'done' ? 'text-ok' : ''}>{i > 0 && ' ← '}{s.name}</span>)}
        </p>
      )}
    </div>
  );
}

const TAB_PHASE: Record<TabKey, string> = { needs: 'request', rfq: 'assessment', proforma: 'agreement', deal: 'agreement', contract: 'agreement', obligations: 'monitoring' };

/** A tab of a later phase: says when it opens instead of offering work the server would refuse. */
function LockedTab(props: { c: CaseData; tab: TabKey }) {
  const opens = props.c.phases.find((p) => p.key === TAB_PHASE[props.tab]);
  const now = props.c.phases.find((p) => p.state === 'current');
  return <Empty icon="locked" title={`این بخش در مرحلهٔ «${opens?.name ?? ''}» باز می‌شود`} text={now ? `پرونده الان در «${now.name}» است. کارهای همین مرحله در «کارها» است.` : undefined} />;
}

/** The case experts by name, with «تغییر» for whoever may move the case. */
function Experts(props: { c: CaseData; onChange: () => void }) {
  const { c } = props;
  const [open, setOpen] = useState(false);
  const f = useForm({ experts: c.experts.map((e) => e.userId) });
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1 text-sm">
      <span className="text-muted">کارشناس پرونده:</span>
      {c.experts.length ? c.experts.map((e) => <Badge key={e.userId}><Icon of="person" size="badge" />{e.name}</Badge>) : <Badge tone="warn">هنوز انتخاب نشده</Badge>}
      {c.canWrite && c.status === 'active' && <Button variant="ghost" onClick={() => { f.setValues({ experts: c.experts.map((e) => e.userId) }); setOpen(true); }}>{c.experts.length ? 'تغییر' : 'انتخاب'}</Button>}
      <Dialog open={open} onClose={() => setOpen(false)} title="کارشناس پرونده">
        <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('cases.experts', { id: c.id }, { experts: v.experts }, key); setOpen(false); props.onChange(); })}>
          <ExpertsPicker active={open} value={f.values.experts} onChange={(ids) => f.set('experts', ids)} error={f.errors.experts} />
          <FormError message={f.errors.form} />
          <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={() => setOpen(false)}>{UI_LABEL.close}</Button></div>
        </form>
      </Dialog>
    </div>
  );
}

/** The request's need cards: what the builder needs, item by item. */
function NeedsTab(props: { c: CaseData; onChange: () => void }) {
  const { c } = props;
  const [edit, setEdit] = useState<Need | 'new' | null>(null);
  const [setProject, setSetProject] = useState(false);
  const write = c.canWrite && c.status === 'active';
  const open = c.needs.filter((n) => n.status === 'open');
  const closed = c.needs.filter((n) => n.status !== 'open');
  return (
    <div className="space-y-4">
      {!c.project && c.kind !== 'purchase' && !c.parentCaseId && (
        <Card>
          <p className="mb-2 text-sm text-warn">پروژهٔ این درخواست هنوز معلوم نیست.</p>
          {write && <Button variant="secondary" onClick={() => setSetProject(true)}>انتخاب پروژه</Button>}
          <ProjectDialog open={setProject} c={c} onClose={() => setSetProject(false)} onDone={props.onChange} />
        </Card>
      )}
      {c.kind === 'barter' && !c.parentCaseId && <MandateCard caseId={c.id} active={c.status === 'active'} />}
      {c.kind === 'barter' && !c.parentCaseId && c.barterType !== 'fractional' && write && <WinnersCard c={c} />}
      <Card title="نیازهای باز" actions={write ? <Button variant="ghost" onClick={() => setEdit('new')}><Icon of="add" size="badge" />نیاز تازه</Button> : undefined}>
        {open.length === 0 ? <Empty icon="cart" title="هنوز نیازی ثبت نشده" text="هر قلمی که سازنده لازم دارد یک کارت نیاز است." /> : (
          <ul className="space-y-2">{open.map((n) => <NeedRow key={n.id} n={n} write={write} onEdit={() => setEdit(n)} onChange={props.onChange} />)}</ul>
        )}
      </Card>
      {closed.length > 0 && (
        <Card title="کنار رفته یا به معامله رسیده">
          <ul className="space-y-2">{closed.map((n) => <NeedRow key={n.id} n={n} write={write} onEdit={() => setEdit(n)} onChange={props.onChange} />)}</ul>
        </Card>
      )}
      {edit && <NeedDialog c={c} need={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); props.onChange(); }} />}
    </div>
  );
}

/** Won cards not yet in a deal, grouped by their winner: one tap opens that supplier's deal case (0034). */
function WinnersCard(props: { c: CaseData }) {
  const toast = useToast();
  const [busy, setBusy] = useState<number | null>(null);
  const won = props.c.needs.filter((n) => n.status === 'open' && n.winnerPartyId && !n.dealCaseId);
  if (!won.length) return null;
  const groups = [...new Set(won.map((n) => n.winnerPartyId!))].map((pid) => ({ pid, name: won.find((n) => n.winnerPartyId === pid)!.winnerName!, needs: won.filter((n) => n.winnerPartyId === pid) }));
  const make = async (g: (typeof groups)[number]) => {
    setBusy(g.pid);
    try { const r = await post<{ id: number }>('cases.dealCase', { id: props.c.id }, { needIds: g.needs.map((n) => n.id) }); navigate(`/cases/${r.id}`); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(null); }
  };
  return (
    <Card title="برنده‌ها، آمادهٔ معامله">
      <ul className="space-y-2">{groups.map((g) => (
        <li key={g.pid} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span><span className="font-medium">{g.name}</span><span className="text-muted"> · {g.needs.map((n) => n.title).join('، ')}</span></span>
          <Button variant="secondary" busy={busy === g.pid} onClick={() => make(g)}>معامله با {g.name}</Button>
        </li>))}</ul>
    </Card>
  );
}

function NeedRow(props: { n: Need; write: boolean; onEdit: () => void; onChange: () => void }) {
  const { n } = props;
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const drop = async (dropped: boolean, reason?: string) => {
    setBusy(true); setErr(null);
    try {
      await post('needs.drop', { id: n.id }, { dropped, reason });
      setAsk(false);
      if (dropped) toast({ tone: 'ok', text: `«${n.title}» کنار رفت.`, undo: async () => { await post('needs.drop', { id: n.id }, { dropped: false }); props.onChange(); } });
      props.onChange();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <li className="rounded-ctl border border-line bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className={`font-medium ${n.status === 'dropped' ? 'text-muted line-through' : ''}`}>{n.title}</p>
          <div className="mt-1 flex flex-wrap gap-1">
            <Badge tone="brand">{NEED_MODE_LABEL[n.mode] ?? n.mode}</Badge>
            {n.against && <Badge>{NEED_AGAINST_LABEL[n.against] ?? n.against}</Badge>}
            {n.categoryName && <Badge>{n.categoryName}</Badge>}
          </div>
          <MetaRow className="mt-1" items={[!!n.quantity && { icon: 'category', label: 'مقدار', text: n.quantity }, n.estValueRials != null && { icon: 'value', label: 'ارزش تقریبی', text: <Money rials={n.estValueRials} /> }]} />
          {n.note && <p className="mt-1 text-sm text-muted">{n.note}</p>}
          {n.statusReason && <p className="mt-1 text-sm text-muted">{NEED_STATUS_LABEL[n.status]}: {n.statusReason}</p>}
          {n.dealCaseId ? <Link to={`/cases/${n.dealCaseId}`} className="mt-1 flex min-h-11 items-center gap-1 text-sm text-brand"><Icon of="cases" size="badge" />معامله با {n.winnerName}</Link>
            : n.winnerName ? <p className="mt-1 flex items-center gap-1 text-sm text-ok"><Icon of="done" size="badge" />برنده: {n.winnerName}</p>
            : n.rfqId ? <Link to={`/rfqs/${n.rfqId}`} className="mt-1 flex min-h-11 items-center gap-1 text-sm text-brand"><Icon of="requests" size="badge" />استعلام و پیشنهادها</Link> : null}
        </div>
        {n.status !== 'open' && <Badge>{NEED_STATUS_LABEL[n.status] ?? n.status}</Badge>}
      </div>
      {props.write && n.status === 'open' && !ask && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={props.onEdit}>ویرایش</Button>
          <Button variant="ghost" onClick={() => setAsk(true)}>کنار گذاشتن</Button>
        </div>
      )}
      {props.write && n.status === 'dropped' && <div className="mt-2"><Button variant="ghost" busy={busy} onClick={() => drop(false)}>باز کردن دوباره</Button></div>}
      {ask && <InlineReason label="چرا کنار می‌رود؟" busy={busy} onCancel={() => setAsk(false)} onSubmit={(r) => drop(true, r)} />}
      {err && <p className="mt-2 text-sm text-bad" role="alert">{err}</p>}
    </li>
  );
}

function NeedDialog(props: { c: CaseData; need: Need | null; onClose: () => void; onDone: () => void }) {
  const n = props.need;
  const f = useForm({ need: n ? { title: n.title, mode: n.mode, against: n.against ?? 'own_property', categoryId: n.categoryId ? String(n.categoryId) : '', quantity: n.quantity ?? '', estValueRials: n.estValueRials, note: n.note ?? '' } : emptyNeed(props.c.kind === 'purchase' ? 'cash' : 'barter') });
  return (
    <Dialog open onClose={props.onClose} title={n ? 'ویرایش نیاز' : 'نیاز تازه'}>
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        if (n) await post('needs.update', { id: n.id }, needBody(v.need), key); else await post('cases.addNeed', { id: props.c.id }, needBody(v.need), key);
        props.onDone();
      })}>
        <NeedFields full idPrefix="need" value={f.values.need} onChange={(x) => f.set('need', x)} errors={f.errors} />
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

function ProjectDialog(props: { open: boolean; c: CaseData; onClose: () => void; onDone: () => void }) {
  const f = useForm({ projectId: '' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title="پروژهٔ درخواست">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('cases.project', { id: props.c.id }, { projectId: Number(v.projectId) }, key); props.onClose(); props.onDone(); })}>
        <Field label="پروژه" error={f.errors.projectId} id="cp-project"><ProjectPicker id="cp-project" active={props.open} value={f.values.projectId} onChange={(v) => f.set('projectId', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

/** The case's own tasks (made by a person, with assignee and deadline), shown in the same list as the stage's tasks. */
function CaseTodos(props: { c: CaseData }) {
  const me = useMe();
  const [adding, setAdding] = useState(false);
  const [n, setN] = useState(0);
  return (
    <div className="mt-3 border-t border-line pt-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">کارهای دستی این پرونده</h3>
        {can(me, 'tasks.write') && <Button variant="ghost" onClick={() => setAdding(true)}><Icon of="add" size="badge" />کار تازه</Button>}
      </div>
      <TodoList view="link" linkType="case" linkId={props.c.id} reloadKey={n} empty="کار دستی‌ای برای این پرونده نیست" />
      {adding && <TodoForm open link={{ type: 'case', id: props.c.id, label: `${props.c.number} — ${props.c.title}` }} onClose={() => setAdding(false)} onDone={() => { setAdding(false); setN((x) => x + 1); }} />}
    </div>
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
      <Card title={`کارهای «${c.stageName}»`}>
        <ul className="space-y-2">
          {c.tasks.map((t) => <TaskRow key={t.id} t={t} active={active} onChange={props.onChange} />)}
        </ul>
        <CaseTodos c={c} />
      </Card>
      {active && c.canWrite && (
        <Card>
          {c.gate.length > 0 ? (
            <div className="mb-3 rounded-ctl bg-warn-soft p-3 text-sm text-warn">
              <ul className="list-inside list-disc">{c.gate.map((g, i) => <li key={i}>{g}</li>)}</ul>
            </div>
          ) : <p className="mb-3"><StatusPill status="done" label="آماده مرحله بعد" /></p>}
          {err && <FormError message={err} />}
          <div className="flex flex-wrap gap-2">
            <Button onClick={advance} busy={busy} disabled={c.gate.length > 0} title={c.gate.length ? 'موارد بالا مانده' : undefined}>مرحله بعد</Button>
            {backTargets.length > 0 && <Button variant="secondary" onClick={() => setBack(true)}>مرحله قبل</Button>}
            {c.onHold ? <Button variant="secondary" onClick={resume}>ادامه</Button> : <Button variant="secondary" onClick={() => setHold(true)}>نگه داشتن</Button>}
            {c.kind !== 'purchase' && <Button variant="ghost" onClick={() => setTypeOpen(true)}>نوع تهاتر</Button>}
            <Button variant="ghost" onClick={() => setExit(true)}>رد یا فسخ</Button>
          </div>
        </Card>
      )}
      {!active && <p className="text-sm text-muted">فقط خواندنی</p>}
      {me && <ReasonDialog open={back} onClose={() => setBack(false)} title="مرحله قبل" choices={backTargets.map((s) => ({ value: s.key, label: s.name }))}
        submit={async (v, key) => { await post('cases.back', { id: c.id }, { toStage: v.choice, reason: v.reason }, key); setBack(false); props.onChange(); }} />}
      <ReasonDialog open={hold} onClose={() => setHold(false)} title="منتظر چه؟" withUntil
        submit={async (v, key) => { await post('cases.hold', { id: c.id }, { hold: true, reason: v.reason, until: v.until || undefined }, key); setHold(false); props.onChange(); }} />
      <ReasonDialog open={exit} onClose={() => setExit(false)} title="رد یا فسخ" choices={[{ value: 'rejected', label: 'رد (پیش از قرارداد)' }, { value: 'cancelled', label: 'فسخ (پس از قرارداد)' }]}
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
  const [ask, setAsk] = useState<'blocked' | 'skipped' | 'done' | 'review' | null>(null);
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
  const can = props.active && mine && !t.auto;
  const finish = (state: 'done' | 'review') => (t.noteRequired && t.state !== 'review' ? setAsk(state) : go(state));
  return (
    <li className="rounded-card border border-line bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className={`font-medium ${t.state === 'done' || t.state === 'skipped' ? 'text-muted line-through' : ''}`}>{t.title}</p>
          <MetaRow className="mt-0.5" items={[
            { icon: 'person', label: 'انجام با', text: STAFF_ROLE_LABEL[t.role] ?? t.role },
            t.mandatory && { icon: 'required', text: 'اجباری' },
            t.needsReview && { icon: 'approver', text: 'نفر دوم' },
            !!t.dueDay && { icon: 'due', label: 'مهلت', text: showDay(t.dueDay) },
          ]} />
          {t.auto && t.state !== 'done' && <p className="mt-1 flex items-center gap-1 text-sm text-muted"><Icon of="onTrack" size="badge" />خودکار، با {t.auto}</p>}
          {t.note && <p className="mt-1 text-sm text-muted">یادداشت: {t.note}</p>}
          {t.blockedReason && <p className="mt-1 flex items-center gap-1 text-sm text-bad"><Icon of="blocked" size="badge" />{t.blockedReason}</p>}
          {t.skipReason && <p className="mt-1 text-sm text-muted">{TASK_STATE_LABEL.skipped}: {t.skipReason}</p>}
        </div>
        <Badge tone={STATE_TONE[t.state]}>{TASK_STATE_LABEL[t.state]}</Badge>
      </div>
      {can && (
        <div className="mt-2 flex flex-wrap gap-2">
          {t.state === 'todo' && <Button variant="secondary" busy={busy} onClick={() => go('doing')}>شروع</Button>}
          {(t.state === 'todo' || t.state === 'doing') && (t.needsReview
            ? <Button busy={busy} onClick={() => finish('review')}>بفرست برای بازبینی</Button>
            : <Button busy={busy} onClick={() => finish('done')}>{t.noteRequired ? 'انجام شد، با یادداشت' : 'انجام شد'}</Button>)}
          {t.state === 'review' && <Button busy={busy} onClick={() => go('done')}>درست است</Button>}
          {t.state === 'review' && <Button variant="secondary" busy={busy} onClick={() => go('doing')}>نیاز به اصلاح</Button>}
          {t.state === 'blocked' && <Button variant="secondary" busy={busy} onClick={() => go('doing')}>ادامه</Button>}
          {t.state === 'skipped' && <Button variant="secondary" busy={busy} onClick={() => go('todo')}>برگرداندن</Button>}
          {(t.state === 'todo' || t.state === 'doing') && <Button variant="ghost" onClick={() => setAsk('blocked')}>{STATUS_LABEL.blocked}</Button>}
          {(t.state === 'todo' || t.state === 'doing') && !t.mandatory && <Button variant="ghost" onClick={() => setAsk('skipped')}>{TASK_STATE_LABEL.skipped}</Button>}
        </div>
      )}
      {ask && <InlineReason label={ask === 'blocked' ? 'منتظر چه؟' : ask === 'skipped' ? 'چرا؟' : 'چه کردید؟ (یک خط)'} busy={busy} onCancel={() => setAsk(null)}
        onSubmit={(text) => (ask === 'done' || ask === 'review' ? go(ask, { note: text }) : go(ask, { reason: text }))} />}
      {err && <p className="mt-2 text-sm text-bad" role="alert">{err}</p>}
    </li>
  );
}

function ReasonDialog(props: { open: boolean; onClose: () => void; title: string; choices?: { value: string; label: string }[]; withUntil?: boolean; submit: (v: { choice: string; reason: string; until: string }, key: string) => Promise<void> }) {
  const f = useForm({ choice: props.choices?.[0]?.value ?? '', reason: '', until: '' });
  return (
    <Dialog open={props.open} onClose={props.onClose} title={props.title}>
      <form onSubmit={f.submit(props.submit)} className="space-y-3">
        {props.choices && <Field label="کدام" error={f.errors.toStage ?? f.errors.status}><Select value={f.values.choice || props.choices[0]?.value || ''} onChange={(v) => f.set('choice', v)} options={props.choices} /></Field>}
        <Field label="دلیل" error={f.errors.reason}><Textarea value={f.values.reason} onChange={(v) => f.set('reason', v)} /></Field>
        {props.withUntil && <Field label="تا (اختیاری)"><DateField optional value={f.values.until} onChange={(v) => f.set('until', v)} /></Field>}
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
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
        <Field label="نوع" error={f.errors.barterType}>
          <Select value={f.values.barterType} onChange={(v) => f.set('barterType', v)} placeholder={UI_LABEL.choose} options={me.barterTypes.map((t) => ({ value: t.key, label: t.label }))} />
        </Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

function PartiesTab(props: { c: CaseData; onChange: () => void }) {
  const { c } = props;
  const me = useMe();
  const f = useForm({ partyId: '', side: 'supplier' });
  const add = f.submit(async (v, key) => { await post('cases.addParty', { id: c.id }, { partyId: Number(v.partyId), side: v.side }, key); f.reset(); props.onChange(); });
  return (
    <div className="space-y-4">
      <Card title={NAV_LABEL.parties}>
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
              <PartyPicker withPlatform value={f.values.partyId} onChange={(v) => f.set('partyId', v)} />
            </Field>
            <Field label="نقش" error={f.errors.side}>
              <Select value={f.values.side} onChange={(v) => f.set('side', v)} options={Object.entries(SIDE_LABEL).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Button type="submit" busy={f.busy}>{UI_LABEL.add}</Button>
            <FormError message={f.errors.form} />
          </form>
        )}
      </Card>
      {c.children.length > 0 && (
        <Card title="زیرپرونده‌ها">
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
      <Card title="سابقه">
        <ul className="space-y-2 text-sm">
          {props.c.events.map((e, i) => <li key={i} className="flex flex-wrap justify-between gap-2"><span>{e.text}</span><span className="flex items-center gap-1 text-xs text-muted"><Icon of="when" size="badge" />{showInstant(e.at)}</span></li>)}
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
