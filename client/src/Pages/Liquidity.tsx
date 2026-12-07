/**
 * The liquidity queue: suppliers who hold a share and need cash, in arrival order, each with a suggested discount and offer,
 * and the three ways out (builder buyback, transfer to a buyer with the builder's consent, purchase by the platform).
 *
 * Rules: the suggestion is shown as a suggestion; the offer is typed by a person; a transfer asks for the builder's written consent;
 * the platform's purchase checks limits and free capital on the server and says which limit stopped it.
 */
import { useState } from 'react';
import { get, post } from '../lib/api.ts';
import { Link } from '../lib/router.tsx';
import { Badge, Button, Empty, ErrorBox, Field, FormError, Money, MoneyInput, PageHeader, Select, Skeleton, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { LIQUIDITY_METHOD_LABEL, LIQUIDITY_STATUS_LABEL } from '../../../shared/glossary.ts';
import { showInstant } from '../../../shared/time.ts';
import { usePageData } from '../lib/page.ts';

interface Row { id: number; partyName: string; assetTitle: string; shareBp: number; releasedBp: number; shareStatus: string; builderName: string; caseId: number | null; expectedRials: number; method: string; status: string; offerRials: number | null; discountBp: number | null; buyerName: string | null; createdAt: string; suggestedDiscountBp: number; suggestedOfferRials: number }

const pct = (bp: number) => `${(bp / 100).toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪`;

export function Liquidity() {
  const q = usePageData<Row[]>();
  return (
    <div>
      <PageHeader title="نقدشوندگی" subtitle="تأمین‌کنندگانی که سهم ملک دارند و نقد لازم دارند؛ به ترتیب رسیدن." />
      {q.error && <ErrorBox message={q.error} retry={q.reload} />}
      {!q.data && !q.error && <Skeleton />}
      {q.data && (q.data.length === 0 ? <Empty title="درخواستی در صف نیست" text="تأمین‌کننده از درگاه یا کارگزار برای او درخواست می‌دهد." /> : (
        <ul className="space-y-2">{q.data.map((r) => <LiqCard key={r.id} r={r} onChange={q.reload} />)}</ul>
      ))}
    </div>
  );
}

function LiqCard(props: { r: Row; onChange: () => void }) {
  const { r } = props;
  const me = useMe();
  const toast = useToast();
  const [offer, setOffer] = useState(false);
  const [busy, setBusy] = useState(false);
  const live = r.status === 'queued' || r.status === 'offered';
  const exec = async (name: 'liquidity.buyback' | 'liquidity.transfer' | 'liquidity.intermediary', body: Record<string, unknown> = {}) => {
    setBusy(true);
    try { await post(name, { id: r.id }, body); toast({ tone: 'ok', text: 'انجام شد.' }); props.onChange(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <li className="rounded-card border border-line bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{r.partyName} — {pct(r.shareBp)} از {r.assetTitle}</p>
          <p className="text-xs text-muted">سازنده: {r.builderName}، آزادشده به نسبت تحویل: {pct(r.releasedBp)}، {showInstant(r.createdAt)}{r.caseId ? <>، <Link to={`/cases/${r.caseId}`} className="text-brand">پرونده</Link></> : null}</p>
        </div>
        <span className="flex gap-1"><Badge tone={live ? 'warn' : 'ok'}>{LIQUIDITY_STATUS_LABEL[r.status]}</Badge><Badge>{LIQUIDITY_METHOD_LABEL[r.method]}</Badge></span>
      </div>
      <p className="mt-2 text-sm">ارزش اسمی <Money rials={r.expectedRials} />، پیشنهاد سامانه: تخفیف {pct(r.suggestedDiscountBp)} یعنی <Money rials={r.suggestedOfferRials} /></p>
      {r.offerRials != null && <p className="text-sm">پیشنهاد داده‌شده: <strong><Money rials={r.offerRials} /></strong>{r.discountBp != null ? ` (تخفیف ${pct(r.discountBp)})` : ''}{r.buyerName ? `، خریدار: ${r.buyerName}` : ''}</p>}
      {live && can(me, 'liquidity.write') && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setOffer((x) => !x)}>{r.status === 'offered' ? 'تغییر پیشنهاد' : 'پیشنهاد دادن'}</Button>
          {r.status === 'offered' && r.method === 'buyback' && <Button busy={busy} onClick={() => exec('liquidity.buyback')}>سازنده بازخرید کرد</Button>}
          {r.status === 'offered' && r.method === 'transfer' && <Button busy={busy} onClick={() => exec('liquidity.transfer', { builderConsent: true })}>رضایت کتبی سازنده رسید؛ انتقال بده</Button>}
          {r.status === 'offered' && r.method === 'intermediary' && can(me, 'investors.write') && <Button busy={busy} onClick={() => exec('liquidity.intermediary')}>مجموعه می‌خرد</Button>}
        </div>
      )}
      {offer && <OfferForm r={r} onDone={() => { setOffer(false); props.onChange(); }} />}
    </li>
  );
}

function OfferForm(props: { r: Row; onDone: () => void }) {
  const parties = useLoad(() => get<{ id: number; name: string; roles: string[] }[]>('parties.list'));
  const f = useForm({ method: props.r.method, offerRials: props.r.offerRials ?? props.r.suggestedOfferRials as number | null, buyerPartyId: '' });
  return (
    <form className="mt-2 space-y-2 rounded-lg bg-sunken p-2" onSubmit={f.submit(async (v, key) => { await post('liquidity.offer', { id: props.r.id }, { method: v.method, offerRials: v.offerRials, buyerPartyId: v.buyerPartyId ? Number(v.buyerPartyId) : undefined }, key); props.onDone(); })}>
      <Field label="روش"><Select value={f.values.method} onChange={(v) => f.set('method', v)} options={Object.entries(LIQUIDITY_METHOD_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
      <Field label="مبلغ پیشنهاد" error={f.errors.offerRials}><MoneyInput rials={f.values.offerRials} onChange={(v) => f.set('offerRials', v)} /></Field>
      {f.values.method === 'transfer' && <Field label="خریدار" error={f.errors.buyerPartyId}><Select value={f.values.buyerPartyId} onChange={(v) => f.set('buyerPartyId', v)} placeholder="انتخاب کنید" options={(parties.data ?? []).filter((p) => p.roles.includes('buyer') || p.roles.includes('investor')).map((p) => ({ value: String(p.id), label: p.name }))} /></Field>}
      <FormError message={f.errors.form} />
      <Button type="submit" busy={f.busy}>ثبت پیشنهاد</Button>
    </form>
  );
}
