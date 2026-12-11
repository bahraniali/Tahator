/**
 * One agreement: its five steps (شرایط → تأیید → قرارداد → اجرا و تحویل → تسویه), what blocks the next step in plain words, who approves,
 * the two brokerage contracts, the offers it was made from, linked agreements, and the tabs for the deal, contract, obligations, files and history (decision 0037).
 *
 * Rules: the blockers come from the server's gate and are always shown beside «مرحله بعد»; the agreement moves on by itself when the last
 * record that blocked it is made, so the button is the fallback; hold, back and exit ask for a reason inline.
 * Never: decides here who may approve (the server refuses); hides why the agreement cannot move on.
 */
import { useState, type ReactNode } from 'react';
import { get, post } from '../lib/api.ts';
import { Link, navigate, useQuery } from '../lib/router.tsx';
import { Badge, Button, Card, DateField, Dialog, ErrorBox, Field, FormError, MetaRow, Money, PageHeader, Select, Skeleton, StatusPill, Tabs, Textarea, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { AGREEMENT_KIND_LABEL, CASE_STATUS_LABEL, NAV_LABEL, SIDE_LABEL, STATUS_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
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
}

const APPROVER_LABEL = { automatic: 'زیر سقف؛ خودکار تأیید می‌شود', commercial: 'خرید نقدی زیر سقف؛ مدیر بازرگانی تأیید می‌کند', committee: 'بالای سقف؛ کمیته تأیید می‌کند (در زبانهٔ معامله)' } as const;

export function AgreementShow() {
  const q = usePageData<AgreementData>();
  const tab = useQuery('tab') ?? 'path';
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const d = q.data;
  const a = d.agreement;
  const ref = { id: a.id, status: a.status };
  const setTab = (k: string) => navigate(`/agreements/${a.id}?tab=${k}`, true);
  const tabs = [
    { key: 'path', label: 'مسیر', count: d.blockers.length || undefined },
    { key: 'deal', label: 'معامله' }, { key: 'contract', label: 'قرارداد' }, { key: 'obligations', label: 'تعهدها' },
    { key: 'files', label: 'طرف‌ها و فایل' }, { key: 'history', label: 'سابقه' },
  ];
  let body: ReactNode;
  if (tab === 'deal') body = <DealPanel c={ref} onChange={q.reload} />;
  else if (tab === 'contract') body = <ContractPanel c={ref} onChange={q.reload} />;
  else if (tab === 'obligations') body = <ObligationsPanel c={ref} onChange={q.reload} />;
  else if (tab === 'files') body = <PartiesTab d={d} />;
  else if (tab === 'history') body = <HistoryTab d={d} />;
  else body = <PathTab d={d} onChange={q.reload} />;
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
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      {body}
    </div>
  );
}

function Steps(props: { steps: AgreementData['steps'] }) {
  return (
    <ol className="mb-4 flex flex-wrap gap-1 text-xs" aria-label="مسیر توافق">
      {props.steps.map((s, i) => (
        <li key={s.key} aria-current={s.state === 'current' ? 'step' : undefined}
          className={`flex min-h-11 min-w-[4.5rem] flex-1 items-center justify-center gap-1 rounded-ctl px-2 text-center leading-tight ${s.state === 'done' ? 'bg-ok-soft text-ok' : s.state === 'current' ? 'bg-brand font-semibold text-on-brand' : 'bg-sunken text-muted'}`}>
          {s.state === 'done' && <Icon of="done" size="badge" />}<span>{(i + 1).toLocaleString('fa-IR')}. {s.name}</span>
        </li>
      ))}
    </ol>
  );
}

/** What blocks the next step, who approves, the brokerage contracts, the offers, links, and the stage buttons. */
function PathTab(props: { d: AgreementData; onChange: () => void }) {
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
          {d.blockers.length > 0 ? (
            <div className="mb-3 rounded-ctl bg-warn-soft p-3 text-sm text-warn">
              <p className="mb-1 font-medium">برای مرحلهٔ بعد مانده:</p>
              <ul className="list-inside list-disc">{d.blockers.map((g, i) => <li key={i}>{g}</li>)}</ul>
            </div>
          ) : <p className="mb-3"><StatusPill status="done" label="آمادهٔ مرحلهٔ بعد" /></p>}
          {d.approver && <Approver d={d} onChange={props.onChange} />}
          {err && <FormError message={err} />}
          {write && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={advance} busy={busy} disabled={d.blockers.length > 0}>مرحلهٔ بعد</Button>
              {backTargets.length > 0 && <Button variant="secondary" onClick={() => setDialog('back')}>مرحلهٔ قبل</Button>}
              {a.onHold ? <Button variant="secondary" onClick={resume}>ادامه</Button> : <Button variant="secondary" onClick={() => setDialog('hold')}>نگه داشتن</Button>}
              <Button variant="ghost" onClick={() => setDialog('exit')}>رد یا فسخ</Button>
            </div>
          )}
        </Card>
      )}
      <Card title="قرارداد کارگزاری دو طرف">
        {d.missingMandates.length > 0 && <p className="mb-2 text-sm text-warn">پیش از امضای قرارداد اصلی، قرارداد کارگزاری {d.missingMandates.join(' و ')} باید امضا شود.</p>}
        <div className="space-y-3">{d.mandates.map((m) => (
          <div key={m.partyId}>
            <p className="mb-1 text-sm"><Link to={`/parties/${m.partyId}`} className="text-brand">{m.name}</Link> <Badge>{SIDE_LABEL[m.side] ?? m.side}</Badge></p>
            <MandateCard partyId={m.partyId} side={m.side === 'builder' ? 'builder' : 'supplier'} />
          </div>))}</div>
      </Card>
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

function PartiesTab(props: { d: AgreementData }) {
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

function HistoryTab(props: { d: AgreementData }) {
  return (
    <Card title="سابقه">
      <ul className="space-y-2 text-sm">{props.d.events.map((e) => (
        <li key={e.id} className="flex flex-wrap justify-between gap-2"><span>{e.text}{e.who ? ` — ${e.who}` : ''}</span>
          <span className="flex items-center gap-1 text-xs text-muted"><Icon of="when" size="badge" />{showInstant(e.at)}</span></li>))}</ul>
    </Card>
  );
}
