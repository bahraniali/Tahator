/**
 * Capital and risk limits: the platform's cash pool, each investor's own account (contributed, result, tied up, free),
 * the exposure limits with their usage, and the positions with their allocation to investors.
 *
 * Rules: every investor's numbers are separate (capital stays in the brokerage company, so separation is shown, not assumed);
 * a limit bar turns amber at 80 % and red at 100 %; closing a position asks for the cash that came back.
 * Never: shows a figure that is not computed from the ledger.
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Link } from '../lib/router.tsx';
import { Badge, Button, Card, Empty, ErrorBox, Field, FormError, Money, MoneyInput, PageHeader, Select, Skeleton, Textarea, useForm, useLoad } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { POSITION_KIND_LABEL } from '../../../shared/glossary.ts';
import { usePageData } from '../lib/page.ts';

interface Overview {
  poolCashRials: number; feesRials: number; profitShareBp: number;
  investors: { id: number; name: string; contributedRials: number; capitalRials: number; resultRials: number; allocatedRials: number; freeRials: number }[];
  limits: { scope: string; refId: number; name: string; limitRials: number; usedRials: number }[];
  positions: { id: number; kind: string; status: string; exposureRials: number; feeRials: number; caseId: number | null; builderName: string; supplierName: string | null; investedRials: number; allocations: { investorName: string; amountRials: number }[] }[];
}
const SCOPE: Record<string, string> = { total: 'کل مجموعه', builder: 'یک سازنده', project: 'یک پروژه', supplier: 'یک تأمین‌کننده' };

export function Investors() {
  const me = useMe();
  const q = usePageData<Overview>();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const d = q.data;
  const write = can(me, 'investors.write');
  return (
    <div className="space-y-4">
      <PageHeader title="سرمایه و سقف ریسک" subtitle={`نقد صندوق و حساب جدای هر سرمایه‌گذار. سهم مجموعه از سود: ${(d.profitShareBp / 100).toLocaleString('fa-IR')}٪`} />
      <div className="grid gap-3 md:grid-cols-2">
        <Card title="نقد صندوق"><p className="text-2xl font-bold"><Money rials={d.poolCashRials} /></p></Card>
        <Card title="درآمد مجموعه"><p className="text-2xl font-bold"><Money rials={d.feesRials} /></p></Card>
      </div>
      <Card title="سرمایه‌گذاران">
        {d.investors.length === 0 ? <p className="text-sm text-muted">هنوز طرفی با نقش «سرمایه‌گذار» ثبت نشده است.</p> : (
          <ul className="divide-y divide-line text-sm">
            {d.investors.map((i) => (
              <li key={i.id} className="py-2">
                <p className="font-medium">{i.name}</p>
                <p className="text-muted">آورده <Money rials={i.contributedRials} />، نتیجه <span className={i.resultRials < 0 ? 'text-bad' : 'text-ok'}><Money rials={i.resultRials} /></span>، درگیر <Money rials={i.allocatedRials} />، آزاد <Money rials={i.freeRials} /></p>
              </li>
            ))}
          </ul>
        )}
        {write && d.investors.length > 0 && <Contribute investors={d.investors} onDone={q.reload} />}
      </Card>
      <Card title="سقف‌های ریسک">
        {d.limits.length === 0 ? <p className="text-sm text-bad">سقف کل ریسک تعیین نشده است؛ تا تعیین نشود، مجموعه وارد هیچ موقعیتی نمی‌شود.</p> : (
          <ul className="space-y-2 text-sm">
            {d.limits.map((l) => {
              const ratio = l.limitRials ? l.usedRials / l.limitRials : 1;
              return (
                <li key={`${l.scope}-${l.refId}`}>
                  <div className="flex justify-between gap-2"><span>{SCOPE[l.scope]}: {l.name}</span><span><Money rials={l.usedRials} /> از <Money rials={l.limitRials} /></span></div>
                  <div className="mt-1 h-2 rounded-full bg-sunken"><div className={`h-2 rounded-full ${ratio >= 1 ? 'bg-bad' : ratio >= 0.8 ? 'bg-warn' : 'bg-ok'}`} style={{ width: `${Math.min(100, ratio * 100)}%` }} /></div>
                </li>
              );
            })}
          </ul>
        )}
        {write && <LimitForm onDone={q.reload} />}
      </Card>
      <Card title="موقعیت‌های مجموعه">
        {d.positions.length === 0 ? <Empty title="موقعیتی نیست" text="خرید سهم، ضمانت یا واسط کامل در پرونده‌ها و صف نقدشوندگی ساخته می‌شود." /> : (
          <ul className="space-y-2">{d.positions.map((p) => <PositionRow key={p.id} p={p} canClose={write} onDone={q.reload} />)}</ul>
        )}
      </Card>
    </div>
  );
}

function Contribute(props: { investors: Overview['investors']; onDone: () => void }) {
  const f = useForm({ investorId: '', amountRials: null as number | null, note: '' });
  return (
    <form className="mt-3 grid gap-2 rounded-lg bg-sunken p-2 md:grid-cols-3" onSubmit={f.submit(async (v, key) => { await post('investors.contribute', { id: Number(v.investorId) }, { amountRials: v.amountRials, note: v.note }, key); f.reset(); props.onDone(); })}>
      <Field label="سرمایه‌گذار" error={f.errors.investorId}><Select value={f.values.investorId} onChange={(v) => f.set('investorId', v)} placeholder="انتخاب کنید" options={props.investors.map((i) => ({ value: String(i.id), label: i.name }))} /></Field>
      <Field label="مبلغ آورده" error={f.errors.amountRials}><MoneyInput rials={f.values.amountRials} onChange={(v) => f.set('amountRials', v)} /></Field>
      <Field label="شماره قرارداد خصوصی یا توضیح"><Textarea rows={1} value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
      <div className="md:col-span-3"><FormError message={f.errors.form} /><Button type="submit" busy={f.busy}>ثبت آورده</Button></div>
    </form>
  );
}

function LimitForm(props: { onDone: () => void }) {
  const parties = useLoad(() => get<{ id: number; name: string; roles: string[] }[]>('parties.list'));
  const projects = useLoad(() => get<{ id: number; name: string }[]>('projects.list'));
  const f = useForm({ scope: 'total', refId: '', limitRials: null as number | null });
  const refs = f.values.scope === 'project' ? (projects.data ?? []).map((p) => ({ value: String(p.id), label: p.name }))
    : (parties.data ?? []).filter((p) => p.roles.includes(f.values.scope === 'builder' ? 'builder' : 'supplier')).map((p) => ({ value: String(p.id), label: p.name }));
  return (
    <form className="mt-3 grid gap-2 rounded-lg bg-sunken p-2 md:grid-cols-3" onSubmit={f.submit(async (v, key) => { await post('investors.limits', {}, { scope: v.scope, refId: v.refId ? Number(v.refId) : 0, limitRials: v.limitRials }, key); f.reset(); props.onDone(); })}>
      <Field label="سقف برای"><Select value={f.values.scope} onChange={(v) => f.set('scope', v)} options={Object.entries(SCOPE).map(([value, label]) => ({ value, label }))} /></Field>
      {f.values.scope !== 'total' ? <Field label="کدام" error={f.errors.refId}><Select value={f.values.refId} onChange={(v) => f.set('refId', v)} placeholder="انتخاب کنید" options={refs} /></Field> : <div />}
      <Field label="سقف" error={f.errors.limitRials}><MoneyInput rials={f.values.limitRials} onChange={(v) => f.set('limitRials', v)} /></Field>
      <div className="md:col-span-3"><FormError message={f.errors.form} /><Button type="submit" busy={f.busy}>ثبت سقف</Button></div>
    </form>
  );
}

function PositionRow(props: { p: Overview['positions'][number]; canClose: boolean; onDone: () => void }) {
  const { p } = props;
  const [open, setOpen] = useState(false);
  const f = useForm({ outcome: 'closed', proceedsRials: null as number | null, lossRials: null as number | null, note: '' });
  return (
    <li className="rounded-lg border border-line p-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <span className="font-medium">{POSITION_KIND_LABEL[p.kind]} — {p.builderName}{p.supplierName ? ` / ${p.supplierName}` : ''}</span>
        <Badge tone={p.status === 'open' ? 'warn' : p.status === 'defaulted' ? 'bad' : 'ok'}>{p.status === 'open' ? 'باز' : p.status === 'defaulted' ? 'نکول' : 'بسته'}</Badge>
      </div>
      <p className="text-muted">ریسک <Money rials={p.exposureRials} />، پرداخت‌شده از صندوق <Money rials={p.investedRials} />{p.feeRials ? <>، کارمزد <Money rials={p.feeRials} /></> : null}{p.caseId ? <>، <Link to={`/cases/${p.caseId}`} className="text-brand">پرونده</Link></> : null}</p>
      <p className="text-xs text-muted">سهم سرمایه‌گذاران: {p.allocations.map((a) => `${a.investorName} ${(a.amountRials / 10).toLocaleString('fa-IR')} تومان`).join('، ')}</p>
      {props.canClose && p.status === 'open' && !open && <Button className="mt-2" variant="secondary" onClick={() => setOpen(true)}>بستن موقعیت</Button>}
      {open && (
        <form className="mt-2 space-y-2" onSubmit={f.submit(async (v, key) => { await post('positions.close', { id: p.id }, { outcome: v.outcome, proceedsRials: v.proceedsRials ?? undefined, lossRials: v.lossRials ?? undefined, note: v.note }, key); setOpen(false); props.onDone(); })}>
          {p.kind === 'guarantee' && <Field label="نتیجه"><Select value={f.values.outcome} onChange={(v) => f.set('outcome', v)} options={[{ value: 'closed', label: 'تعهدات انجام شد؛ ضمانت آزاد' }, { value: 'defaulted', label: 'نکول؛ مجموعه پرداخت کرد' }]} /></Field>}
          {p.kind !== 'guarantee' && <Field label="مبلغ برگشتی (فروش یا تسویه)" error={f.errors.proceedsRials}><MoneyInput rials={f.values.proceedsRials} onChange={(v) => f.set('proceedsRials', v)} /></Field>}
          {p.kind === 'guarantee' && f.values.outcome === 'defaulted' && <Field label="مبلغ پرداختی" error={f.errors.lossRials}><MoneyInput rials={f.values.lossRials} onChange={(v) => f.set('lossRials', v)} /></Field>}
          <FormError message={f.errors.form} />
          <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت</Button><Button variant="secondary" onClick={() => setOpen(false)}>بستن</Button></div>
        </form>
      )}
    </li>
  );
}
