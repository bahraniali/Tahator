/**
 * One agreement: a progress strip, current-stage actions, and expandable sections for its deal, contract, obligations, files and history.
 *
 * Rules: the blockers come from the server's gate and are always shown beside «مرحله بعد»; the agreement moves on by itself when the last
 * record that blocked it is made, so the button is the fallback; hold, back and exit ask for a reason inline. Existing detail links open their section.
 * Never: decides here who may approve (the server refuses); hides why the agreement cannot move on.
 */
import { useState, type ReactNode } from 'react';
import { get, post } from '../lib/api.ts';
import { Link, navigate, useQuery } from '../lib/router.tsx';
import { InlineReason } from '../Components/InlineReason.tsx';
import { Badge, Button, Card, DateField, Dialog, ErrorBox, Field, FormError, MetaRow, Money, PageHeader, Select, Skeleton, StatusPill, Textarea, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { AGREEMENT_KIND_LABEL, CASE_STATUS_LABEL, NAV_LABEL, SIDE_LABEL, STAFF_ROLE_LABEL, STATUS_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { Icon } from '../lib/icons.tsx';
import { MandateCard } from '../Components/Mandate.tsx';
import { Files } from '../Components/Files.tsx';
import { showInstant } from '../../../shared/time.ts';
import { DealPanel } from './case/DealPanel.tsx';
import { ContractPanel } from './case/ContractPanel.tsx';
import { ObligationsPanel } from './case/ObligationsPanel.tsx';
import { usePageData } from '../lib/page.ts';

interface AgreementData {
  agreement: {
    id: number; number: string; kind: string; title: string; stageKey: string; stageName: string; status: string; statusReason: string | null; onHold: boolean; onHoldReason: string | null;
    disputed: boolean; projectId: number | null; ownerUserId: number | null; createdAt: string; backTo: string[];
  };
  owner: string | null;
  steps: { key: string; name: string; state: 'done' | 'current' | 'todo' }[];
  blockers: string[];
  approver: 'automatic' | 'commercial' | 'committee' | null;
  missingMandates: string[];
  parties: { partyId: number; name: string; side: string }[];
  mandates: { partyId: number; name: string; side: string; status: string | null; feeBp: number | null }[];
  offers: { id: number; needId: number; title: string; version: number; goodsRials: number; servicesRials: number; propertyBp: number; deliveryDays: number; scopeNote: string | null }[];
  links: { id: number; number: string; title: string; status: string; stageKey: string; reason: string }[];
  events: { id: number; kind: string; text: string; at: string; who: string | null }[];
  work: WorkRow[];
  next: { mine: boolean; row: WorkRow } | null;
}
type WorkTarget = { to: 'deal' | 'contract' | 'obligations' | 'approve' | 'send' | 'close' } | { to: 'party'; partyId: number };
interface WorkRow { key: string; title: string; done: boolean; role: string; after: string | null; early: boolean; canAct: boolean; mine: boolean; target: WorkTarget }
const roleName = (r: string) => (r === 'owner' ? 'مسئول توافق' : STAFF_ROLE_LABEL[r] ?? r);

const APPROVER_LABEL = { automatic: 'زیر سقف؛ خودکار تأیید می‌شود', commercial: 'خرید نقدی زیر سقف؛ مدیر بازرگانی تأیید می‌کند', committee: 'کمیته در بخش «اقلام، تصمیم‌ها و ضمانت‌ها» تصمیم می‌گیرد' } as const;
const DETAIL_KEYS = ['deal', 'contract', 'obligations', 'files', 'history'];
const STAGE_DETAIL: Record<string, string> = { terms: 'deal', contract: 'contract', execution: 'obligations', settlement: 'obligations' };

export function AgreementShow() {
  const q = usePageData<AgreementData>();
  const requestedDetail = useQuery('tab');
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const d = q.data;
  const a = d.agreement;
  const stageDetail = a.status === 'active' ? (d.approver === 'committee' ? 'deal' : STAGE_DETAIL[a.stageKey]) : undefined;
  const initialDetail = requestedDetail && DETAIL_KEYS.includes(requestedDetail) ? requestedDetail : stageDetail;
  return (
    <div>
      <PageHeader title={a.title} actions={<Link to="/agreements" className="flex min-h-11 items-center gap-1 text-sm text-brand"><Icon of="cases" size="badge" />{NAV_LABEL.cases}</Link>} />
      <MetaRow className="-mt-2 mb-3" items={[
        { icon: 'regNo', label: 'شماره', text: <bdi className="num">{a.number}</bdi> }, { icon: 'category', text: AGREEMENT_KIND_LABEL[a.kind] ?? a.kind },
        !!a.projectId && { icon: 'projects', text: <Link to={`/projects/${a.projectId}`} className="text-brand">پروژه</Link> },
        !!d.owner && { icon: 'person', label: 'مسئول', text: d.owner },
      ]} />
      <div className="mb-3 flex flex-wrap gap-1">
        {a.status !== 'active' && <StatusPill status={a.status === 'closed' ? 'done' : 'rejected'} label={`${CASE_STATUS_LABEL[a.status] ?? a.status}${a.statusReason ? `: ${a.statusReason}` : ''}`} />}
        {a.onHold && <StatusPill status="onHold" label={`${STATUS_LABEL.onHold}: ${a.onHoldReason ?? ''}`} />}
        {a.disputed && <StatusPill status="disputes" />}
      </div>
      <Steps steps={d.steps} />
      <Opened key={`${a.id}:${a.stageKey}:${initialDetail ?? ''}`} d={d} initial={initialDetail} onChange={q.reload} />
    </div>
  );
}

function Steps(props: { steps: AgreementData['steps'] }) {
  return (
    <ol className="mb-4 grid grid-cols-5 gap-1 text-xs" aria-label="مسیر توافق">
      {props.steps.map((s, i) => (
        <li key={s.key} aria-current={s.state === 'current' ? 'step' : undefined}
          className={`flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-ctl px-1 text-center leading-tight sm:px-2 ${s.state === 'done' ? 'bg-ok-soft text-ok' : s.state === 'current' ? 'bg-brand font-semibold text-on-brand' : 'bg-sunken text-muted'}`}>
          {s.state === 'done' && <span aria-hidden="true" className="hidden sm:inline-flex"><Icon of="done" size="badge" /></span>}
          <span>{(i + 1).toLocaleString('fa-IR')}. {s.name}{s.state === 'done' && <span className="sr-only">، انجام شد</span>}</span>
        </li>
      ))}
    </ol>
  );
}

/** The stage's work and the details below it share which detail section is open, so a row's button can open its section. */
/** Deletes the agreement for good (before anything binding); its needs open again; only a line in each party's history stays. */
function DeleteAgreement(props: { id: number; number: string }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const del = async (reason: string) => {
    setBusy(true); setErr(null);
    try {
      await post('agreements.delete', { id: props.id }, { reason });
      toast({ tone: 'ok', text: `توافق ${props.number} حذف شد؛ نیازهایش دوباره باز است و در تاریخچهٔ طرف‌ها ثبت ماند.` });
      navigate('/agreements');
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div data-delete-agreement>
      {ask
        ? <InlineReason label="چرا این توافق کامل حذف می‌شود؟ (نیازهایش با پیشنهادها دوباره باز می‌شوند)" busy={busy} onCancel={() => setAsk(false)} onSubmit={del} />
        : <Button variant="quiet" icon="remove" className="hover:!text-bad" onClick={() => setAsk(true)}>حذف کامل توافق</Button>}
      <FormError message={err ?? undefined} />
    </div>
  );
}

function Opened(props: { d: AgreementData; initial?: string; onChange: () => void }) {
  const [open, setOpen] = useState(props.initial);
  const show = (k: string) => { setOpen(k); requestAnimationFrame(() => document.getElementById(`agreement-detail-head-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })); };
  return (
    <AgreementWork d={props.d} onChange={props.onChange} show={show}>
      <AgreementDetails d={props.d} open={open} setOpen={setOpen} onChange={props.onChange} />
    </AgreementWork>
  );
}

/** Details stay on the same page, with one panel mounted at a time. */
function AgreementDetails(props: { d: AgreementData; open?: string; setOpen: (k?: string) => void; onChange: () => void }) {
  const { open, setOpen } = props;
  const ref = { id: props.d.agreement.id, status: props.d.agreement.status };
  const sections = [
    { key: 'deal', label: 'اقلام، تصمیم‌ها و ضمانت‌ها', panel: <DealPanel c={ref} onChange={props.onChange} /> },
    { key: 'contract', label: 'سند قرارداد', panel: <ContractPanel c={ref} onChange={props.onChange} /> },
    { key: 'obligations', label: 'تعهدها', panel: <ObligationsPanel c={ref} onChange={props.onChange} /> },
    { key: 'files', label: 'طرف‌ها و فایل‌ها', panel: <PartiesDetails d={props.d} /> },
    { key: 'history', label: 'سابقه', panel: <HistoryDetails d={props.d} /> },
  ];
  const first = sections.find((s) => s.key === open);
  const ordered = first ? [first, ...sections.filter((s) => s !== first)] : sections;
  return (
    <div className="space-y-2">
      {ordered.map((s) => (
        <div key={s.key}>
          <h2 id={`agreement-detail-head-${s.key}`} className="scroll-mt-4">
            <button type="button" aria-expanded={open === s.key} aria-controls={`agreement-detail-${s.key}`}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-ctl border border-line bg-surface px-3 text-start text-sm font-semibold"
              onClick={() => setOpen(open === s.key ? undefined : s.key)}>
              {s.label}<span aria-hidden="true" className="text-muted">{open === s.key ? '−' : '+'}</span>
            </button>
          </h2>
          <div id={`agreement-detail-${s.key}`} hidden={open !== s.key} className="mt-2">
            {open === s.key && s.panel}
          </div>
        </div>
      ))}
    </div>
  );
}

/** What blocks the next step, who approves, and the context for work on this agreement. */
function AgreementWork(props: { d: AgreementData; onChange: () => void; show: (k: string) => void; children: ReactNode }) {
  const { d } = props;
  const a = d.agreement;
  const me = useMe();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | 'back' | 'hold' | 'exit' | 'link'>(null);
  const active = a.status === 'active';
  const write = active && can(me, 'cases.write');
  const advance = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await post<{ stage: string }>('cases.advance', { id: a.id }, {});
      toast({ tone: 'ok', text: r.stage === 'closed' ? 'توافق بسته شد.' : 'توافق به مرحلهٔ بعد رفت.' });
      props.onChange();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const resume = async () => { await post('cases.hold', { id: a.id }, { hold: false }); props.onChange(); };
  const backTargets = a.backTo.map((k) => ({ value: k, label: d.steps.find((s) => s.key === k)?.name ?? k }));
  return (
    <div className="space-y-4">
      {active && (
        <Card title={`مرحلهٔ «${a.stageName}»`}>
          {d.next && (
            <p className={`mb-3 rounded-ctl p-3 text-sm font-medium ${d.next.mine ? 'bg-brand-soft text-brand' : 'bg-sunken'}`} data-next>
              {d.next.mine ? `نوبت شما: ${d.next.row.title}` : `منتظر ${roleName(d.next.row.role)}: ${d.next.row.title}`}
            </p>
          )}
          {a.onHold && <p className="mb-3 text-sm text-warn">{STATUS_LABEL.onHold}: {a.onHoldReason}</p>}
          <ul className="divide-y divide-line" aria-label="کارهای این مرحله">
            {d.work.filter((r) => !r.early).map((r) => <WorkItem key={r.key} r={r} d={d} show={props.show} advance={advance} busy={busy} onChange={props.onChange} />)}
          </ul>
          {d.work.some((r) => r.early) && <>
            <p className="mt-3 text-xs text-muted">از همین حالا می‌شود انجام داد (پیش از امضای قرارداد لازم است):</p>
            <ul className="divide-y divide-line">{d.work.filter((r) => r.early).map((r) => <WorkItem key={r.key} r={r} d={d} show={props.show} advance={advance} busy={busy} onChange={props.onChange} />)}</ul>
          </>}
          {d.work.length === 0 && d.blockers.length > 0 && (
            <ul className="list-inside list-disc text-sm text-warn">{d.blockers.map((g, i) => <li key={i}>{g}</li>)}</ul>
          )}
          {err && <FormError message={err} />}
          {write && (
            <details className="mt-3">
              <summary className="flex min-h-11 cursor-pointer items-center text-sm text-muted">کارهای دیگر: نگه داشتن، مرحلهٔ قبل، رد یا فسخ</summary>
              <div className="flex flex-wrap gap-2 pt-2">
                {d.blockers.length === 0 && !d.work.some((r) => r.target.to === 'send' || r.target.to === 'close') && <Button icon="done" onClick={advance} busy={busy}>مرحلهٔ بعد</Button>}
                {backTargets.length > 0 && <Button variant="secondary" icon="undo" onClick={() => setDialog('back')}>مرحلهٔ قبل</Button>}
                {a.onHold ? <Button variant="secondary" icon="onTrack" onClick={resume}>ادامه</Button> : <Button variant="secondary" icon="onHold" onClick={() => setDialog('hold')}>نگه داشتن</Button>}
                <Button variant="quiet" icon="blocked" onClick={() => setDialog('exit')}>رد یا فسخ</Button>
              </div>
            </details>
          )}
        </Card>
      )}
      {props.children}
      {d.offers.length > 0 && (
        <Card title="ساخته‌شده از پیشنهاد">
          <ul className="divide-y divide-line text-sm">{d.offers.map((o) => (
            <li key={o.id} className="py-2">
              <Link to={`/needs/${o.needId}`} className="font-medium text-brand">{o.title}</Link> <span className="text-xs text-muted">نسخهٔ {o.version.toLocaleString('fa-IR')}</span>
              <MetaRow className="mt-1" items={[
                { icon: 'kindGoods', label: 'کالا', text: <Money rials={o.goodsRials} /> }, o.servicesRials > 0 && { icon: 'kindService', label: 'خدمت', text: <Money rials={o.servicesRials} /> },
                o.propertyBp > 0 && { icon: 'builder', label: 'سهم ملکی', text: `${(o.propertyBp / 100).toLocaleString('fa-IR')}٪` }, { icon: 'due', label: 'تحویل', text: `${o.deliveryDays.toLocaleString('fa-IR')} روز` },
              ]} />
            </li>))}</ul>
        </Card>
      )}
      <Card title="توافق‌های وابسته" actions={write ? <Button variant="ghost" onClick={() => setDialog('link')}>وصل کردن</Button> : undefined}>
        {d.links.length === 0 ? <p className="text-sm text-muted">به توافق دیگری وابسته نیست. اگر دو توافق باید با هم اجرا شوند (مثلاً سهم ملکی که میان دو تأمین‌کننده تقسیم شده)، وصلشان کنید تا لغو یکی دیگری را نگه دارد.</p> : (
          <ul className="space-y-1 text-sm">{d.links.map((l) => (
            <li key={l.id}><Link to={`/agreements/${l.id}`} className="text-brand"><bdi className="num">{l.number}</bdi> {l.title}</Link> <span className="text-xs text-muted">— {l.reason}</span></li>))}</ul>
        )}
      </Card>
      {can(me, 'cases.write') && can(me, 'deals.write') && <DeleteAgreement id={a.id} number={a.number} />}
      {!active && <p className="text-sm text-muted">فقط خواندنی</p>}
      <ReasonDialog open={dialog === 'back'} onClose={() => setDialog(null)} title="مرحلهٔ قبل" choices={backTargets}
        submit={async (v, key) => { await post('cases.back', { id: a.id }, { toStage: v.choice, reason: v.reason }, key); setDialog(null); props.onChange(); }} />
      <ReasonDialog open={dialog === 'hold'} onClose={() => setDialog(null)} title="منتظر چه؟" withUntil
        submit={async (v, key) => { await post('cases.hold', { id: a.id }, { hold: true, reason: v.reason, until: v.until || undefined }, key); setDialog(null); props.onChange(); }} />
      <ReasonDialog open={dialog === 'exit'} onClose={() => setDialog(null)} title="رد یا فسخ" choices={[{ value: 'rejected', label: 'رد (پیش از قرارداد)' }, { value: 'cancelled', label: 'فسخ (پس از قرارداد)' }]}
        submit={async (v, key) => { await post('cases.exit', { id: a.id }, { status: v.choice, reason: v.reason }, key); setDialog(null); props.onChange(); }} />
      {dialog === 'link' && <LinkDialog id={a.id} onClose={() => setDialog(null)} onDone={() => { setDialog(null); props.onChange(); }} />}
    </div>
  );
}

const OPEN_LABEL = { deal: 'باز کردن اقلام', contract: 'باز کردن سند', obligations: 'باز کردن تعهدها' } as const;

/** One row of the stage's work: done or not, whose job, what it waits for, and the button to do it here. */
function WorkItem(props: { r: WorkRow; d: AgreementData; show: (k: string) => void; advance: () => void; busy: boolean; onChange: () => void }) {
  const { r } = props;
  const [opened, setOpened] = useState(false);
  const t = r.target;
  const mandateOf = t.to === 'party' && r.key.startsWith('mandate') ? props.d.parties.find((p) => p.partyId === t.partyId) : undefined;
  let action: ReactNode = null;
  if (!r.done && r.canAct) {
    if (t.to === 'deal' || t.to === 'contract' || t.to === 'obligations') action = <Button variant="secondary" onClick={() => props.show(t.to)}>{OPEN_LABEL[t.to]}</Button>;
    else if (t.to === 'send' || t.to === 'close') action = <Button busy={props.busy} onClick={props.advance}>{r.title}</Button>;
    else if (mandateOf) action = <Button variant="secondary" onClick={() => setOpened((x) => !x)}>{opened ? UI_LABEL.close : 'انجام'}</Button>;
    else if (t.to === 'party') action = <Link to={`/parties/${t.partyId}`} className="flex min-h-11 items-center text-sm text-brand">صفحهٔ طرف</Link>;
  }
  return (
    <li className="py-2" data-work={r.key}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-start gap-2 text-sm">
          <span aria-hidden="true" className={r.done ? 'text-ok' : 'text-muted'}>{r.done ? <Icon of="done" size="badge" /> : '○'}</span>
          <span>
            <span className={r.done ? 'text-muted' : 'font-medium'}>{r.title}</span>{r.done && <span className="sr-only">، انجام شد</span>}
            {!r.done && <span className="block text-xs text-muted">با: {roleName(r.role)}{r.after ? ` · پس از «${r.after}»` : ''}{r.mine ? ' · کار شما' : ''}</span>}
          </span>
        </span>
        {action}
      </div>
      {t.to === 'approve' && !r.done && r.canAct && <div className="mt-2"><Approver d={props.d} onChange={props.onChange} /></div>}
      {opened && mandateOf && <div className="mt-2"><MandateCard partyId={mandateOf.partyId} side={mandateOf.side === 'builder' ? 'builder' : 'supplier'} onChange={props.onChange} /></div>}
    </li>
  );
}

/** Who approves this agreement; a cash purchase below the limit is approved here by the commercial manager. */
function Approver(props: { d: AgreementData; onChange: () => void }) {
  const me = useMe();
  const [ask, setAsk] = useState<null | 'revise' | 'reject'>(null);
  const f = useForm({ note: '' });
  const decide = (decision: string) => f.submit(async (v, key) => { await post('agreements.approvePurchase', { id: props.d.agreement.id }, { decision, note: v.note || undefined }, key); setAsk(null); props.onChange(); });
  const approver = props.d.approver!;
  return (
    <div className="mb-3 space-y-2">
      <p className="text-sm"><span className="text-muted">تأیید: </span>{APPROVER_LABEL[approver]}</p>
      {approver === 'commercial' && can(me, 'purchases.approve') && (ask ? (
        <form className="space-y-2" onSubmit={decide(ask)}>
          <Field label={ask === 'revise' ? 'چه چیزی اصلاح شود؟' : 'چرا رد می‌شود؟'} error={f.errors.note}><Textarea value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
          <FormError message={f.errors.form} />
          <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={() => setAsk(null)}>{UI_LABEL.close}</Button></div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button busy={f.busy} onClick={() => void decide('approve')()}>تأیید خرید</Button>
          <Button variant="secondary" onClick={() => setAsk('revise')}>برگرداندن برای اصلاح</Button>
          <Button variant="ghost" onClick={() => setAsk('reject')}>رد</Button>
          <FormError message={f.errors.form} />
        </div>
      ))}
    </div>
  );
}

function LinkDialog(props: { id: number; onClose: () => void; onDone: () => void }) {
  const list = useLoad(() => get<{ id: number; number: string; title: string }[]>('agreements.list'), []);
  const f = useForm({ otherId: '', reason: '' });
  return (
    <Dialog open onClose={props.onClose} title="وصل کردن به توافق دیگر">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('agreements.link', { id: props.id }, { otherId: Number(v.otherId), reason: v.reason }, key); props.onDone(); })}>
        <Field label="کدام توافق" error={f.errors.otherId}>
          <Select value={f.values.otherId} onChange={(v) => f.set('otherId', v)} placeholder={UI_LABEL.choose}
            options={(list.data ?? []).filter((x) => x.id !== props.id).map((x) => ({ value: String(x.id), label: `${x.number} — ${x.title}` }))} />
        </Field>
        <Field label="چرا به هم وابسته‌اند" error={f.errors.reason}><Textarea value={f.values.reason} onChange={(v) => f.set('reason', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

function ReasonDialog(props: { open: boolean; onClose: () => void; title: string; choices?: { value: string; label: string }[]; withUntil?: boolean; submit: (v: { choice: string; reason: string; until: string }, key: string) => Promise<void> }) {
  const f = useForm({ choice: '', reason: '', until: '' });
  const choice = f.values.choice || props.choices?.[0]?.value || '';
  return (
    <Dialog open={props.open} onClose={props.onClose} title={props.title}>
      <form onSubmit={f.submit((v, key) => props.submit({ ...v, choice }, key))} className="space-y-3">
        {props.choices && <Field label="کدام" error={f.errors.toStage ?? f.errors.status}><Select value={choice} onChange={(v) => f.set('choice', v)} options={props.choices} /></Field>}
        <Field label="دلیل" error={f.errors.reason}><Textarea value={f.values.reason} onChange={(v) => f.set('reason', v)} /></Field>
        {props.withUntil && <Field label="تا (اختیاری)"><DateField optional value={f.values.until} onChange={(v) => f.set('until', v)} /></Field>}
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

function PartiesDetails(props: { d: AgreementData }) {
  return (
    <div className="space-y-4">
      <Card title={NAV_LABEL.parties}>
        <ul className="divide-y divide-line">{props.d.parties.map((p) => (
          <li key={`${p.partyId}-${p.side}`} className="flex min-h-11 items-center justify-between">
            <Link to={`/parties/${p.partyId}`} className="text-brand">{p.name}</Link><Badge>{SIDE_LABEL[p.side] ?? p.side}</Badge>
          </li>))}</ul>
      </Card>
      <Files ownerType="case" ownerId={props.d.agreement.id} />
    </div>
  );
}

function HistoryDetails(props: { d: AgreementData }) {
  return (
    <Card title="سابقه">
      <ul className="space-y-2 text-sm">{props.d.events.map((e) => (
        <li key={e.id} className="flex flex-wrap justify-between gap-2"><span>{e.text}{e.who ? ` — ${e.who}` : ''}</span>
          <span className="flex items-center gap-1 text-xs text-muted"><Icon of="when" size="badge" />{showInstant(e.at)}</span></li>))}</ul>
    </Card>
  );
}
