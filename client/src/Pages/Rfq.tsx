/**
 * A request for quotes: items, who was invited and who answered, quotes compared side by side (goods, services, total, days, tier),
 * recording a quote for a supplier, and the award.
 *
 * Rules: cheapest and fastest are marked, not chosen; the award is a deliberate tap at the «انتخاب تأمین‌کننده» stage.
 */
import { get, post } from '../lib/api.ts';
import { Link, navigate } from '../lib/router.tsx';
import { Badge, Button, Card, ErrorBox, Field, FormError, Input, Money, MoneyInput, PageHeader, Select, Skeleton, useForm, useLoad, useToast } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { showDay } from '../../../shared/time.ts';

interface Rfq {
  id: number; caseId: number; title: string; needByDay: string | null; status: string; awardedQuoteId: number | null;
  items: { id: number; title: string; lineKind: string; quantity: number; unit: string | null }[];
  invites: { partyId: number; name: string; quoted: boolean }[];
  quotes: { id: number; supplierPartyId: number; supplierName: string; goodsRials: number; servicesRials: number; totalRials: number; deliveryDays: number; notes: string | null; cheapest: boolean; fastest: boolean; tier: string | null }[];
}

export function RfqShow(props: { id: number }) {
  const me = useMe();
  const toast = useToast();
  const q = useLoad(() => get<Rfq>('rfqs.show', { id: props.id }), [props.id]);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={5} />;
  const r = q.data;
  const open = r.status === 'open';
  const award = async (quoteId: number) => {
    try { await post('rfqs.award', { id: r.id }, { quoteId }); navigate(`/cases/${r.caseId}?tab=deal`); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title={r.title} subtitle={`${open ? 'باز' : r.status === 'awarded' ? 'انتخاب شد' : 'لغو'}${r.needByDay ? `، نیاز تا ${showDay(r.needByDay)}` : ''}`} actions={<Link to={`/cases/${r.caseId}?tab=rfq`} className="text-sm text-brand">بازگشت به پرونده</Link>} />
      <Card title="اقلام"><ul className="text-sm">{r.items.map((i) => <li key={i.id}>{i.lineKind === 'goods' ? 'کالا' : 'خدمت'}: {i.title} × {i.quantity.toLocaleString('fa-IR')} {i.unit ?? ''}</li>)}</ul></Card>
      <Card title="دعوت‌شده‌ها"><div className="flex flex-wrap gap-1">{r.invites.map((i) => <Badge key={i.partyId} tone={i.quoted ? 'ok' : 'neutral'}>{i.name}{i.quoted ? '، پیشنهاد داد' : '، منتظر'}</Badge>)}</div></Card>
      <Card title="مقایسه پیشنهادها">
        {r.quotes.length === 0 ? <p className="text-sm text-muted">هنوز پیشنهادی نرسیده است.</p> : (
          <ul className="space-y-2">
            {r.quotes.map((x) => (
              <li key={x.id} className={`rounded-lg border p-3 ${r.awardedQuoteId === x.id ? 'border-ok' : 'border-line'}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{x.supplierName}</span>
                  <span className="flex gap-1">{x.cheapest && <Badge tone="ok">ارزان‌ترین</Badge>}{x.fastest && <Badge tone="brand">سریع‌ترین</Badge>}{x.tier && <Badge>رتبه {x.tier}</Badge>}{r.awardedQuoteId === x.id && <Badge tone="ok">انتخاب شد</Badge>}</span>
                </div>
                <p className="mt-1 text-sm">کالا <Money rials={x.goodsRials} />، خدمات <Money rials={x.servicesRials} />، جمع <strong><Money rials={x.totalRials} /></strong>، تحویل {x.deliveryDays.toLocaleString('fa-IR')} روز</p>
                {x.notes && <p className="text-xs text-muted">{x.notes}</p>}
                {open && can(me, 'procurement.write') && <Button className="mt-2" variant="secondary" onClick={() => award(x.id)}>انتخاب این پیشنهاد</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {open && can(me, 'procurement.write') && <QuoteForm r={r} onDone={q.reload} />}
    </div>
  );
}

function QuoteForm(props: { r: Rfq; onDone: () => void }) {
  const f = useForm({ supplierPartyId: '', goodsRials: null as number | null, servicesRials: null as number | null, deliveryDays: '', notes: '' });
  return (
    <Card title="ثبت پیشنهاد یک تأمین‌کننده">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { await post('rfqs.quote', { id: props.r.id }, { supplierPartyId: Number(v.supplierPartyId), goodsRials: v.goodsRials ?? 0, servicesRials: v.servicesRials ?? 0, deliveryDays: Number(v.deliveryDays), notes: v.notes }, key); f.reset(); props.onDone(); })}>
        <Field label="تأمین‌کننده" error={f.errors.supplierPartyId}><Select value={f.values.supplierPartyId} onChange={(v) => f.set('supplierPartyId', v)} placeholder="انتخاب کنید" options={props.r.invites.map((i) => ({ value: String(i.partyId), label: i.name }))} /></Field>
        <div className="grid gap-2 md:grid-cols-2">
          <Field label="مبلغ کالا" error={f.errors.goodsRials}><MoneyInput rials={f.values.goodsRials} onChange={(v) => f.set('goodsRials', v)} /></Field>
          <Field label="مبلغ خدمات"><MoneyInput rials={f.values.servicesRials} onChange={(v) => f.set('servicesRials', v)} /></Field>
        </div>
        <Field label="مدت تحویل (روز)" error={f.errors.deliveryDays}><Input value={f.values.deliveryDays} onChange={(v) => f.set('deliveryDays', v)} inputMode="numeric" dir="ltr" /></Field>
        <Field label="توضیح"><Input value={f.values.notes} onChange={(v) => f.set('notes', v)} /></Field>
        <FormError message={f.errors.form} />
        <Button type="submit" busy={f.busy}>ثبت پیشنهاد</Button>
      </form>
    </Card>
  );
}
