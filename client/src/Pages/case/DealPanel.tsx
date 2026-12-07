/**
 * The deal tab: legs (who gives what to whom), balance with the automatic cash difference, valuations, the committee's decision,
 * guarantees, locked shares, the platform's guarantee or full-intermediary role, and child cases of a fractional barter.
 *
 * Rules: the balance line says in plain words who receives more than it gives; legs change only while the deal is a draft;
 * a package offering adds its goods and services as separate legs; the free share of each asset is shown before choosing.
 * Never: hides an imbalance or a limit warning.
 */
import { useState } from 'react';
import { get, post } from '../../lib/api.ts';
import { Link } from '../../lib/router.tsx';
import { Badge, Button, Card, Empty, ErrorBox, Field, FormError, Input, Money, MoneyInput, Select, Skeleton, Textarea, useForm, useLoad, useToast } from '../../Components/ui.tsx';
import { can, useMe } from '../../main.tsx';
import { DEAL_STATUS_LABEL, GUARANTEE_KIND_LABEL, LEG_KIND_LABEL, SIDE_LABEL, VALUATION_LABEL } from '../../../../shared/glossary.ts';
import { showDay } from '../../../../shared/time.ts';
import type { CaseData } from '../CaseShow.tsx';

export interface Leg { id: number; fromPartyId: number; fromName: string; toPartyId: number; toName: string; kind: string; title: string; assetId: number | null; assetTitle: string | null; shareBp: number | null; valueRials: number; dueDay: string | null; condition: string | null; autoBalance: boolean }
export interface DealData {
  caseId: number; caseKind: string; stageKey: string; fractionalParent: boolean;
  children: { caseId: number; number: string; title: string; stageKey: string; dealId: number | null; dealStatus: string | null; shareBp: number | null }[];
  parties: { partyId: number; name: string; side: string }[];
  assets: { id: number; title: string; kind: string; ownerPartyId: number; baseValueRials: number; status: string; freeBp: number }[];
  offerings: { id: number; title: string; kind: string; supplierPartyId: number; barterPriceRials: number | null; cashPriceRials: number | null }[];
  deal: { id: number; kind: string; status: string; valuationMethod: string; indexName: string | null } | null;
  legs: Leg[]; balance: { balanced: boolean; parties: { partyId: number; name: string; givesRials: number; getsRials: number; netRials: number }[] };
  limitWarnings: string[];
  valuations: { id: number; subjectType: string; subjectId: number; valueRials: number; note: string | null; day: string; appraiser: string }[];
  decisions: { decision: string; conditions: string | null; at: string; decidedBy: string }[];
  guarantees: { id: number; partyId: number; partyName: string; kind: string; amountRials: number; dueDay: string | null; reference: string | null; status: string }[];
  shares: { id: number; assetTitle: string; partyName: string; shareBp: number; releasedBp: number; status: string }[];
  contracts: { id: number; version: number; status: string; sha256: string; body: string; signedAt: string | null; registrationCode: string | null; createdBy: string; signedBy: string | null; createdAt: string }[];
  rfqId: number | null;
}

const pct = (bp: number | null) => (bp == null ? '—' : `${(bp / 100).toLocaleString('fa-IR', { maximumFractionDigits: 2 })}٪`);

export function useDeal(caseId: number) {
  return useLoad(() => get<DealData>('deals.forCase', { id: caseId }), [caseId]);
}

export function DealPanel(props: { c: CaseData; onChange: () => void }) {
  const q = useDeal(props.c.id);
  const me = useMe();
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={5} />;
  const d = q.data;
  const reload = () => { q.reload(); props.onChange(); };
  const active = props.c.status === 'active';
  if (d.fractionalParent) return <Children d={d} active={active} onChange={reload} />;
  if (!d.deal) {
    return (
      <div className="space-y-4">
        {active && can(me, 'deals.write') && d.caseKind !== 'purchase' ? <NewDeal caseId={d.caseId} onDone={reload} /> : (
          <Empty title="هنوز معامله‌ای نیست" text={d.caseKind === 'purchase' ? 'معامله خرید با انتخاب پیشنهاد در تب «استعلام و پیشنهادها» ساخته می‌شود.' : 'کارگزار ساختار معامله را می‌سازد.'} />
        )}
        {active && can(me, 'investors.write') && d.caseKind !== 'purchase' && ['intake', 'screening', 'qualification', 'structuring'].includes(d.stageKey) && <FullIntermediary d={d} onDone={reload} />}
      </div>
    );
  }
  const draft = d.deal.status === 'draft';
  return (
    <div className="space-y-4">
      <Card title="اقلام معامله" actions={<Badge tone={draft ? 'warn' : 'ok'}>{DEAL_STATUS_LABEL[d.deal.status]}</Badge>}>
        <p className="mb-2 text-sm text-muted">روش ارزش‌گذاری: {VALUATION_LABEL[d.deal.valuationMethod]}{d.deal.indexName ? ` (${d.deal.indexName})` : ''}</p>
        <Legs d={d} editable={draft && active && can(me, 'deals.write')} onChange={reload} />
        {draft && active && can(me, 'deals.write') && <AddLeg d={d} onDone={reload} />}
      </Card>
      <BalanceCard d={d} canBalance={draft && active && can(me, 'deals.write')} onChange={reload} />
      {can(me, 'valuation.write') && draft && active && <Valuation d={d} onDone={reload} />}
      {d.valuations.length > 0 && (
        <Card title="ارزش‌گذاری‌ها">
          <ul className="space-y-1 text-sm">{d.valuations.map((v) => <li key={v.id}><Money rials={v.valueRials} /> — {v.appraiser} — {showDay(v.day)}{v.note ? ` — ${v.note}` : ''}</li>)}</ul>
        </Card>
      )}
      <Committee d={d} onDone={reload} />
      <Guarantees d={d} active={active} onDone={reload} />
      {d.shares.length > 0 && (
        <Card title="سهم‌های قفل‌شده دارایی">
          <ul className="space-y-2 text-sm">
            {d.shares.map((s) => (
              <li key={s.id}>
                <div className="flex flex-wrap justify-between gap-2"><span>{pct(s.shareBp)} از {s.assetTitle} به نام {s.partyName}</span><Badge tone={s.status === 'blocked' ? 'bad' : s.status === 'final' ? 'ok' : 'neutral'}>{s.status === 'provisional' ? 'موقت' : s.status === 'final' ? 'قطعی' : s.status === 'blocked' ? 'در اختلاف' : s.status === 'transferred' ? 'واگذار شد' : 'لغو'}</Badge></div>
                <div className="mt-1 h-2 rounded-full bg-sunken" role="img" aria-label={`آزادشده ${pct(s.releasedBp)}`}><div className="h-2 rounded-full bg-ok" style={{ width: `${(s.releasedBp / Math.max(1, s.shareBp)) * 100}%` }} /></div>
                <p className="mt-0.5 text-xs text-muted">آزادشده به نسبت تحویل: {pct(s.releasedBp)}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {!draft && d.legs.some((l) => l.kind === 'asset_share') && d.shares.length === 0 && can(me, 'deals.write') && active && <LockButton dealId={d.deal.id} onDone={reload} />}
      {can(me, 'investors.write') && active && !['settled', 'cancelled'].includes(d.deal.status) && d.parties.some((p) => p.side === 'supplier') && <PlatformGuarantee d={d} onDone={reload} />}
    </div>
  );
}

function NewDeal(props: { caseId: number; onDone: () => void }) {
  const f = useForm({ valuationMethod: 'fixed', indexName: '' });
  return (
    <Card title="شروع ساختار معامله">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('deals.create', { id: props.caseId }, { valuationMethod: v.valuationMethod, indexName: v.indexName || undefined }, key); props.onDone(); })}>
        <Field label="روش ارزش‌گذاری سهم ملک" error={f.errors.valuationMethod} hint="در تورم، «شاخص‌دار» یا «متراژ ثابت» از ارزش ریالی ثابت امن‌تر است.">
          <Select value={f.values.valuationMethod} onChange={(v) => f.set('valuationMethod', v)} options={Object.entries(VALUATION_LABEL).map(([value, label]) => ({ value, label }))} />
        </Field>
        {f.values.valuationMethod === 'indexed' && <Field label="نام شاخص تعدیل" error={f.errors.indexName}><Input value={f.values.indexName} onChange={(v) => f.set('indexName', v)} placeholder="مثلاً شاخص بهای مصالح ساختمانی" /></Field>}
        <FormError message={f.errors.form} />
        <Button type="submit" busy={f.busy}>ساختن معامله</Button>
      </form>
    </Card>
  );
}

function Legs(props: { d: DealData; editable: boolean; onChange: () => void }) {
  const toast = useToast();
  if (!props.d.legs.length) return <p className="text-sm text-muted">هنوز قلمی تعریف نشده است.</p>;
  const remove = async (id: number) => { try { await post('deals.removeLeg', { id }, {}); props.onChange(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } };
  return (
    <ul className="divide-y divide-line text-sm">
      {props.d.legs.map((l) => (
        <li key={l.id} className="py-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-medium">{l.title} {l.autoBalance && <Badge tone="brand">مابه‌التفاوت</Badge>}</p>
              <p className="text-xs text-muted">{LEG_KIND_LABEL[l.kind]}، از {l.fromName} به {l.toName}{l.shareBp ? `، ${pct(l.shareBp)}` : ''}{l.dueDay ? `، سررسید ${showDay(l.dueDay)}` : ''}</p>
              {l.condition && <p className="text-xs text-muted">شرط: {l.condition}</p>}
            </div>
            <div className="flex items-center gap-2"><Money rials={l.valueRials} />{props.editable && !l.autoBalance && <button className="text-xs text-bad" onClick={() => remove(l.id)}>حذف</button>}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function AddLeg(props: { d: DealData; onDone: () => void }) {
  const d = props.d;
  const f = useForm({ fromPartyId: '', toPartyId: '', source: 'offering', offeringId: '', kind: 'goods', title: '', assetId: '', sharePct: '100', areaM2: '', valueRials: null as number | null, dueDay: '', condition: '' });
  const from = Number(f.values.fromPartyId);
  const offerings = d.offerings.filter((o) => o.supplierPartyId === from);
  const assets = d.assets.filter((a) => a.ownerPartyId === from);
  const asset = d.assets.find((a) => a.id === Number(f.values.assetId));
  const isShare = f.values.source === 'asset';
  const submit = f.submit(async (v, key) => {
    const body: Record<string, unknown> = { fromPartyId: from, toPartyId: Number(v.toPartyId), dueDay: v.dueDay || undefined, condition: v.condition || undefined };
    if (v.source === 'offering') Object.assign(body, { offeringId: Number(v.offeringId), valueRials: v.valueRials ?? undefined });
    else if (v.source === 'asset') Object.assign(body, { kind: 'asset_share', assetId: Number(v.assetId), shareBp: Math.round(Number(v.sharePct) * 100), areaM2: v.areaM2 ? Number(v.areaM2) : undefined, valueRials: v.valueRials ?? undefined });
    else Object.assign(body, { kind: v.kind, title: v.title, valueRials: v.valueRials ?? undefined });
    await post('deals.addLeg', { id: d.deal!.id }, body, key);
    f.setValues({ ...v, offeringId: '', title: '', assetId: '', valueRials: null, condition: '' });
    props.onDone();
  });
  return (
    <form onSubmit={submit} className="mt-4 space-y-3 rounded-lg bg-sunken p-3">
      <p className="text-sm font-semibold">افزودن قلم</p>
      <div className="grid gap-2 md:grid-cols-2">
        <Field label="دهنده" error={f.errors.fromPartyId}><Select value={f.values.fromPartyId} onChange={(v) => f.set('fromPartyId', v)} placeholder="انتخاب کنید" options={d.parties.map((p) => ({ value: String(p.partyId), label: `${p.name} (${SIDE_LABEL[p.side] ?? p.side})` }))} /></Field>
        <Field label="گیرنده" error={f.errors.toPartyId}><Select value={f.values.toPartyId} onChange={(v) => f.set('toPartyId', v)} placeholder="انتخاب کنید" options={d.parties.filter((p) => p.partyId !== from).map((p) => ({ value: String(p.partyId), label: p.name }))} /></Field>
      </div>
      <Field label="چه چیزی می‌دهد؟">
        <Select value={f.values.source} onChange={(v) => f.set('source', v)} options={[{ value: 'offering', label: 'کالا، خدمت یا بسته از فهرست' }, { value: 'asset', label: 'سهم از ملک یا دارایی' }, { value: 'other', label: 'پول نقد یا قلم دیگر' }]} />
      </Field>
      {f.values.source === 'offering' && (
        <Field label="کالا یا خدمت" error={f.errors.offeringId} hint={offerings.length ? 'بسته به اقلام کالا و خدمت جدا تبدیل می‌شود.' : 'این طرف در فهرست کالا و خدمات چیزی ندارد.'}>
          <Select value={f.values.offeringId} onChange={(v) => f.set('offeringId', v)} placeholder="انتخاب کنید" options={offerings.map((o) => ({ value: String(o.id), label: `${o.title}${o.kind === 'package' ? ' (بسته)' : ''}` }))} />
        </Field>
      )}
      {isShare && <>
        <Field label="دارایی" error={f.errors.assetId}><Select value={f.values.assetId} onChange={(v) => f.set('assetId', v)} placeholder={assets.length ? 'انتخاب کنید' : 'این طرف دارایی ثبت‌شده‌ای ندارد'} options={assets.map((a) => ({ value: String(a.id), label: `${a.title} — آزاد ${pct(a.freeBp)}` }))} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="سهم (درصد)" error={f.errors.shareBp} hint={asset ? `آزاد: ${pct(asset.freeBp)}` : undefined}><Input value={f.values.sharePct} onChange={(v) => f.set('sharePct', v)} inputMode="decimal" dir="ltr" /></Field>
          {d.deal!.valuationMethod === 'area' && <Field label="متراژ سهم" error={f.errors.areaM2}><Input value={f.values.areaM2} onChange={(v) => f.set('areaM2', v)} inputMode="decimal" dir="ltr" /></Field>}
        </div>
      </>}
      {f.values.source === 'other' && (
        <div className="grid gap-2 md:grid-cols-2">
          <Field label="نوع" error={f.errors.kind}><Select value={f.values.kind} onChange={(v) => f.set('kind', v)} options={['cash', 'goods', 'service', 'credit'].map((k) => ({ value: k, label: LEG_KIND_LABEL[k]! }))} /></Field>
          <Field label="عنوان" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} /></Field>
        </div>
      )}
      <Field label={f.values.source === 'offering' ? 'ارزش (خالی = قیمت تهاتری فهرست)' : 'ارزش'} error={f.errors.valueRials}><MoneyInput rials={f.values.valueRials} onChange={(v) => f.set('valueRials', v)} /></Field>
      <div className="grid gap-2 md:grid-cols-2">
        <Field label="سررسید (میلادی ۲۰۲۷-۰۳-۲۰)" error={f.errors.dueDay}><Input value={f.values.dueDay} onChange={(v) => f.set('dueDay', v)} dir="ltr" placeholder="2027-03-20" /></Field>
        <Field label="شرط (اختیاری)"><Input value={f.values.condition} onChange={(v) => f.set('condition', v)} placeholder="مثلاً پس از اتمام اسکلت" /></Field>
      </div>
      <FormError message={f.errors.form} />
      <Button type="submit" busy={f.busy}>افزودن</Button>
    </form>
  );
}

function BalanceCard(props: { d: DealData; canBalance: boolean; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const b = props.d.balance;
  const run = async () => { setBusy(true); setErr(null); try { await post('deals.balance', { id: props.d.deal!.id }, {}); props.onChange(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  return (
    <Card title="تراز معامله" actions={<Badge tone={b.balanced ? 'ok' : 'warn'}>{b.balanced ? 'تراز است' : 'تراز نیست'}</Badge>}>
      <ul className="space-y-1 text-sm">
        {b.parties.map((p) => (
          <li key={p.partyId} className="flex flex-wrap justify-between gap-2">
            <span>{p.name}</span>
            <span className="text-muted">می‌دهد <Money rials={p.givesRials} />، می‌گیرد <Money rials={p.getsRials} />{p.netRials !== 0 && <span className={p.netRials > 0 ? 'text-warn' : 'text-bad'}>، {p.netRials > 0 ? 'بیشتر می‌گیرد' : 'کمتر می‌گیرد'}: <Money rials={Math.abs(p.netRials)} /></span>}</span>
          </li>
        ))}
      </ul>
      {props.d.limitWarnings.map((w, i) => <p key={i} className="mt-2 rounded-lg bg-warn-soft p-2 text-sm text-warn">{w}</p>)}
      {err && <p className="mt-2 text-sm text-bad">{err}</p>}
      {props.canBalance && !b.balanced && b.parties.length >= 2 && <Button className="mt-3" busy={busy} onClick={run}>تراز با مابه‌التفاوت نقدی</Button>}
    </Card>
  );
}

function Valuation(props: { d: DealData; onDone: () => void }) {
  const f = useForm({ legId: '', valueRials: null as number | null, note: '' });
  return (
    <Card title="ثبت ارزش‌گذاری کارشناسی">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('deals.valuation', { id: props.d.deal!.id }, { subjectType: 'leg', subjectId: Number(v.legId), valueRials: v.valueRials, note: v.note }, key); f.reset(); props.onDone(); })}>
        <Field label="قلم" error={f.errors.subjectId}><Select value={f.values.legId} onChange={(v) => f.set('legId', v)} placeholder="انتخاب کنید" options={props.d.legs.filter((l) => !l.autoBalance).map((l) => ({ value: String(l.id), label: l.title }))} /></Field>
        <Field label="ارزش کارشناسی" error={f.errors.valueRials}><MoneyInput rials={f.values.valueRials} onChange={(v) => f.set('valueRials', v)} /></Field>
        <Field label="توضیح"><Input value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
        <FormError message={f.errors.form} />
        <Button type="submit" busy={f.busy}>ثبت ارزش</Button>
      </form>
    </Card>
  );
}

function Committee(props: { d: DealData; onDone: () => void }) {
  const me = useMe();
  const f = useForm({ decision: 'approve', conditions: '' });
  const show = props.d.stageKey === 'committee' && props.d.deal!.status === 'draft' && can(me, 'committee.decide');
  if (!show && !props.d.decisions.length) return null;
  return (
    <Card title="کمیته ریسک">
      {props.d.decisions.map((x, i) => <p key={i} className="text-sm">{x.decision === 'approve' ? 'تأیید' : x.decision === 'revise' ? 'اصلاح' : 'رد'} — {x.decidedBy}{x.conditions ? ` — ${x.conditions}` : ''}</p>)}
      {show && (
        <form className="mt-3 space-y-3" onSubmit={f.submit(async (v, key) => { await post('deals.committee', { id: props.d.deal!.id }, v, key); props.onDone(); })}>
          <Field label="تصمیم"><Select value={f.values.decision} onChange={(v) => f.set('decision', v)} options={[{ value: 'approve', label: 'تأیید' }, { value: 'revise', label: 'برگشت برای اصلاح' }, { value: 'reject', label: 'رد' }]} /></Field>
          <Field label="شرط‌ها یا دلیل" error={f.errors.conditions}><Textarea value={f.values.conditions} onChange={(v) => f.set('conditions', v)} /></Field>
          <FormError message={f.errors.decision ?? f.errors.form} />
          <Button type="submit" busy={f.busy}>ثبت مصوبه</Button>
        </form>
      )}
    </Card>
  );
}

function Guarantees(props: { d: DealData; active: boolean; onDone: () => void }) {
  const me = useMe();
  const toast = useToast();
  const f = useForm({ partyId: '', kind: 'cheque', amountRials: null as number | null, dueDay: '', reference: '' });
  const release = async (id: number) => { try { await post('guarantees.release', { id }, {}); props.onDone(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } };
  const editable = can(me, 'guarantees.write') && props.active && props.d.deal!.status !== 'draft';
  if (!editable && !props.d.guarantees.length) return null;
  return (
    <Card title="ضمانت‌ها">
      <ul className="space-y-1 text-sm">
        {props.d.guarantees.map((g) => (
          <li key={g.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>{GUARANTEE_KIND_LABEL[g.kind]} از {g.partyName} — <Money rials={g.amountRials} />{g.reference ? ` — ${g.reference}` : ''}</span>
            <span className="flex items-center gap-2"><Badge tone={g.status === 'held' ? 'brand' : g.status === 'seized' ? 'bad' : 'ok'}>{g.status === 'held' ? 'نزد مجموعه' : g.status === 'seized' ? 'ضبط شد' : 'آزاد شد'}</Badge>
              {editable && g.status === 'held' && ['handover', 'settlement'].includes(props.d.stageKey) && <button className="text-xs text-brand underline" onClick={() => release(g.id)}>آزاد کن</button>}</span>
          </li>
        ))}
      </ul>
      {editable && (
        <form className="mt-3 grid gap-2 md:grid-cols-2" onSubmit={f.submit(async (v, key) => { await post('deals.guarantee', { id: props.d.deal!.id }, { ...v, partyId: Number(v.partyId), dueDay: v.dueDay || undefined }, key); f.reset(); props.onDone(); })}>
          <Field label="از طرف" error={f.errors.partyId}><Select value={f.values.partyId} onChange={(v) => f.set('partyId', v)} placeholder="انتخاب کنید" options={props.d.parties.filter((p) => p.side !== 'platform').map((p) => ({ value: String(p.partyId), label: p.name }))} /></Field>
          <Field label="نوع" error={f.errors.kind}><Select value={f.values.kind} onChange={(v) => f.set('kind', v)} options={['cheque', 'promissory_note', 'bank_guarantee', 'power_of_attorney'].map((k) => ({ value: k, label: GUARANTEE_KIND_LABEL[k]! }))} /></Field>
          <Field label="مبلغ" error={f.errors.amountRials}><MoneyInput rials={f.values.amountRials} onChange={(v) => f.set('amountRials', v)} /></Field>
          <Field label="شماره یا مشخصه"><Input value={f.values.reference} onChange={(v) => f.set('reference', v)} /></Field>
          <div className="md:col-span-2"><FormError message={f.errors.form} /><Button type="submit" busy={f.busy}>ثبت ضمانت</Button></div>
        </form>
      )}
    </Card>
  );
}

function LockButton(props: { dealId: number; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Card title="قفل سهم دارایی">
      <p className="text-sm text-muted">با امضای قرارداد خودکار قفل می‌شود؛ اگر می‌خواهید زودتر رزرو شود، اینجا بزنید.</p>
      {err && <p className="mt-2 text-sm text-bad">{err}</p>}
      <Button className="mt-2" variant="secondary" busy={busy} onClick={async () => { setBusy(true); setErr(null); try { await post('deals.lockAssets', { id: props.dealId }, {}); props.onDone(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } }}>قفل کن</Button>
    </Card>
  );
}

function PlatformGuarantee(props: { d: DealData; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const f = useForm({ supplierPartyId: '', amountRials: null as number | null, feeRials: null as number | null });
  if (!open) return <Button variant="ghost" onClick={() => setOpen(true)}>ضمانت تعهدات تأمین‌کننده توسط مجموعه</Button>;
  return (
    <Card title="ضمانت مجموعه (واسط مالی، شکل ۲)">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('intermediary.guarantee', { id: props.d.deal!.id }, { supplierPartyId: Number(v.supplierPartyId), amountRials: v.amountRials, feeRials: v.feeRials ?? 0 }, key); setOpen(false); props.onDone(); })}>
        <p className="text-sm text-muted">مجموعه ریسک تحویل این تأمین‌کننده را می‌پذیرد؛ از سقف ریسک و سرمایه آزاد سرمایه‌گذاران کم می‌شود.</p>
        <Field label="تأمین‌کننده" error={f.errors.supplierPartyId}><Select value={f.values.supplierPartyId} onChange={(v) => f.set('supplierPartyId', v)} placeholder="انتخاب کنید" options={props.d.parties.filter((p) => p.side === 'supplier').map((p) => ({ value: String(p.partyId), label: p.name }))} /></Field>
        <Field label="مبلغ ضمانت" error={f.errors.amountRials}><MoneyInput rials={f.values.amountRials} onChange={(v) => f.set('amountRials', v)} /></Field>
        <Field label="کارمزد" error={f.errors.feeRials}><MoneyInput rials={f.values.feeRials} onChange={(v) => f.set('feeRials', v)} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ثبت ضمانت مجموعه</Button><Button variant="secondary" onClick={() => setOpen(false)}>بستن</Button></div>
      </form>
    </Card>
  );
}

function FullIntermediary(props: { d: DealData; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const parties = useLoad(() => (open ? get<{ id: number; name: string; roles: string[] }[]>('parties.list') : Promise.resolve([])), [open]);
  const assets = useLoad(() => (open ? get<{ id: number; title: string; ownerPartyId: number; committedBp: number }[]>('assets.list') : Promise.resolve([])), [open]);
  const f = useForm({ supplierPartyId: '', builderPartyId: '', title: '', valueRials: null as number | null, assetId: '', sharePct: '', dueDay: '' });
  if (!open) return <Button variant="ghost" onClick={() => setOpen(true)}>مجموعه طرف هر دو قرارداد شود (واسط کامل)</Button>;
  const builder = Number(f.values.builderPartyId);
  return (
    <Card title="واسط کامل (شکل ۳)">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('intermediary.full', { id: props.d.caseId }, { supplierPartyId: Number(v.supplierPartyId), builderPartyId: builder, title: v.title, valueRials: v.valueRials, assetId: Number(v.assetId), shareBp: Math.round(Number(v.sharePct) * 100), dueDay: v.dueDay || undefined }, key);
        setOpen(false); props.onDone();
      })}>
        <p className="text-sm text-muted">مجموعه کالا را از تأمین‌کننده نقد می‌خرد و در برابر سهم ملک به سازنده می‌دهد؛ پرداخت نقدی از صندوق و در سقف ریسک است.</p>
        <Field label="تأمین‌کننده" error={f.errors.supplierPartyId}><Select value={f.values.supplierPartyId} onChange={(v) => f.set('supplierPartyId', v)} placeholder="انتخاب کنید" options={(parties.data ?? []).filter((p) => p.roles.includes('supplier') || p.roles.includes('service_provider')).map((p) => ({ value: String(p.id), label: p.name }))} /></Field>
        <Field label="سازنده" error={f.errors.builderPartyId}><Select value={f.values.builderPartyId} onChange={(v) => f.set('builderPartyId', v)} placeholder="انتخاب کنید" options={(parties.data ?? []).filter((p) => p.roles.includes('builder')).map((p) => ({ value: String(p.id), label: p.name }))} /></Field>
        <Field label="کالا یا خدمت" error={f.errors.title}><Input value={f.values.title} onChange={(v) => f.set('title', v)} /></Field>
        <Field label="ارزش" error={f.errors.valueRials}><MoneyInput rials={f.values.valueRials} onChange={(v) => f.set('valueRials', v)} /></Field>
        <Field label="دارایی سازنده" error={f.errors.assetId}><Select value={f.values.assetId} onChange={(v) => f.set('assetId', v)} placeholder="انتخاب کنید" options={(assets.data ?? []).filter((a) => a.ownerPartyId === builder).map((a) => ({ value: String(a.id), label: `${a.title} — آزاد ${pct(10000 - a.committedBp)}` }))} /></Field>
        <Field label="سهم مجموعه (درصد)" error={f.errors.shareBp}><Input value={f.values.sharePct} onChange={(v) => f.set('sharePct', v)} inputMode="decimal" dir="ltr" /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>ساختن معامله واسط</Button><Button variant="secondary" onClick={() => setOpen(false)}>بستن</Button></div>
      </form>
    </Card>
  );
}

function Children(props: { d: DealData; active: boolean; onChange: () => void }) {
  const me = useMe();
  const parties = useLoad(() => get<{ id: number; name: string; roles: string[] }[]>('parties.list'));
  const f = useForm({ supplierPartyId: '' });
  const total = props.d.children.reduce((s, ch) => s + (ch.shareBp ?? 0), 0);
  return (
    <div className="space-y-4">
      <Card title="تهاتر چندطرفه: هر تأمین‌کننده یک زیرپرونده">
        <p className="mb-2 text-sm text-muted">جمع سهم‌های تعریف‌شده در زیرپرونده‌ها: {pct(total)} (سقف ۱۰۰٪ هنگام قفل کنترل می‌شود)</p>
        {props.d.children.length === 0 ? <p className="text-sm text-muted">هنوز زیرپرونده‌ای نیست.</p> : (
          <ul className="divide-y divide-line text-sm">
            {props.d.children.map((ch) => (
              <li key={ch.caseId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link to={`/cases/${ch.caseId}?tab=deal`} className="text-brand">{ch.number} — {ch.title}</Link>
                <span className="flex gap-1">{ch.shareBp ? <Badge>{pct(ch.shareBp)}</Badge> : null}<Badge tone={ch.dealStatus && ch.dealStatus !== 'draft' ? 'ok' : 'neutral'}>{ch.dealStatus ? DEAL_STATUS_LABEL[ch.dealStatus] : 'بدون معامله'}</Badge></span>
              </li>
            ))}
          </ul>
        )}
        {props.active && can(me, 'cases.write') && ['intake', 'screening', 'qualification', 'structuring'].includes(props.d.stageKey) && (
          <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={f.submit(async (v, key) => { await post('cases.child', { id: props.d.caseId }, { supplierPartyId: Number(v.supplierPartyId) }, key); f.reset(); props.onChange(); })}>
            <div className="min-w-60 flex-1"><Field label="تأمین‌کننده تازه" error={f.errors.supplierPartyId ?? f.errors.form}><Select value={f.values.supplierPartyId} onChange={(v) => f.set('supplierPartyId', v)} placeholder="انتخاب کنید" options={(parties.data ?? []).filter((p) => p.roles.includes('supplier') || p.roles.includes('service_provider')).map((p) => ({ value: String(p.id), label: p.name }))} /></Field></div>
            <Button type="submit" busy={f.busy}>باز کردن زیرپرونده</Button>
          </form>
        )}
      </Card>
    </div>
  );
}
