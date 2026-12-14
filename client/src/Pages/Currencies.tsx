/**
 * Settings → «واحدهای پول»: which foreign currencies are on, and finance's rate of the day (in toman for one unit), with the last rates.
 *
 * Rules: rates are typed by finance (no online source); a rate is never edited, a new one is added; switching needs settings.write,
 *        a rate needs prices.write, and the server checks both again.
 * Never: shows a rate that was not entered; converts on the device.
 */
import { useState } from 'react';
import { usePageData } from '../lib/page.ts';
import { post } from '../lib/api.ts';
import { Badge, Button, Card, DateField, Empty, ErrorBox, Field, FormError, Input, MoneyInput, PageHeader, Skeleton, useForm, useToast } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { NAV_LABEL, UI_LABEL } from '../../../shared/glossary.ts';
import { showDay } from '../../../shared/time.ts';
import type { CurrencyRow } from '../Components/Currency.tsx';
import { AttachPicker, AttachedFiles, uploadAll } from '../Components/Attach.tsx';

export function Currencies() {
  const q = usePageData<CurrencyRow[]>();
  const me = useMe();
  const [adding, setAdding] = useState(false);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  return (
    <div className="space-y-3">
      <PageHeader title={NAV_LABEL.currencies} subtitle="حساب‌ها به ریال می‌ماند؛ هر مبلغ ارزی با نرخ همان روز ثبت می‌شود."
        actions={can(me, 'settings.write') && !adding ? <Button variant="secondary" onClick={() => setAdding(true)}>ارز تازه</Button> : undefined} />
      {adding && <AddCurrency onClose={() => setAdding(false)} onDone={() => { setAdding(false); q.reload(); }} />}
      {!q.data ? <Skeleton lines={4} /> : q.data.length === 0 ? <Empty icon="prices" title="ارزی تعریف نشده" /> : (
        <div className="grid gap-3 md:grid-cols-2">{q.data.map((c) => <CurrencyCard key={c.code} c={c} onChange={q.reload} />)}</div>
      )}
    </div>
  );
}

function CurrencyCard(props: { c: CurrencyRow; onChange: () => void }) {
  const me = useMe();
  const toast = useToast();
  const [rate, setRate] = useState(false);
  const [busy, setBusy] = useState(false);
  const c = props.c;
  const toggle = async () => {
    setBusy(true);
    try {
      await post('currencies.active', { code: c.code }, { active: !c.active });
      props.onChange();
      toast({ tone: 'ok', text: c.active ? `«${c.name}» خاموش شد.` : `«${c.name}» روشن شد.`, undo: async () => { await post('currencies.active', { code: c.code }, { active: c.active }); props.onChange(); } });
    } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <div data-currency={c.code}><Card>
      <div className="flex items-start justify-between gap-2">
        <div><h2 className="font-bold">{c.name} <span className="text-muted" dir="ltr">{c.code}</span></h2>
          <p className="text-sm text-muted">{c.rates[0] ? <>نرخ {showDay(c.rates[0].day)}: {(c.rates[0].rateRials / 10).toLocaleString('fa-IR')} تومان</> : 'هنوز نرخی ثبت نشده.'}</p></div>
        <Badge tone={c.active ? 'ok' : 'neutral'}>{c.active ? 'روشن' : 'خاموش'}</Badge>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {can(me, 'prices.write') && !rate && <Button variant="secondary" onClick={() => setRate(true)}>نرخ امروز</Button>}
        {can(me, 'settings.write') && <Button variant="ghost" busy={busy} onClick={toggle}>{c.active ? 'خاموش کن' : 'روشن کن'}</Button>}
      </div>
      {c.rates[0] && <AttachedFiles ownerType="rate" ownerId={c.rates[0].id} label="منبع نرخ" />}
      {rate && <RateForm c={c} onClose={() => setRate(false)} onDone={() => { setRate(false); props.onChange(); }} />}
      {c.rates.length > 1 && (
        <details className="mt-2 text-sm">
          <summary className="min-h-11 cursor-pointer py-2 text-muted">نرخ‌های پیشین</summary>
          <ul className="space-y-1">{c.rates.slice(1).map((r, n) => <li key={n} className="text-muted">{showDay(r.day)}: {(r.rateRials / 10).toLocaleString('fa-IR')} تومان</li>)}</ul>
        </details>
      )}
    </Card></div>
  );
}

function RateForm(props: { c: CurrencyRow; onClose: () => void; onDone: () => void }) {
  const f = useForm({ rateRials: null as number | null, day: '' });
  const [files, setFiles] = useState<File[]>([]);
  return (
    <form aria-label={`نرخ ${props.c.name}`} className="mt-3 space-y-3 rounded-ctl bg-sunken p-3" onSubmit={f.submit(async (v, key) => {
      const r = await post<{ id: number }>('currencies.rate', { code: props.c.code }, { rateRials: v.rateRials, day: v.day || undefined }, key);
      await uploadAll('rate', r.id, files, 'rate_source');
      props.onDone();
    })}>
      <Field label={`یک ${props.c.name} به تومان`} error={f.errors.rateRials}><MoneyInput rials={f.values.rateRials} onChange={(v) => f.set('rateRials', v)} /></Field>
      <Field label="روز" hint="خالی یعنی امروز" error={f.errors.day}><DateField optional value={f.values.day} onChange={(v) => f.set('day', v)} /></Field>
      <AttachPicker files={files} onChange={setFiles} label="پیوست منبع نرخ" hint="مثلاً عکس تابلوی صرافی یا صفحهٔ سایت." />
      <FormError message={f.errors.form} />
      <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
    </form>
  );
}

function AddCurrency(props: { onClose: () => void; onDone: () => void }) {
  const f = useForm({ code: '', name: '', decimals: '2' });
  return (
    <Card>
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('currencies.add', {}, { code: v.code.trim().toUpperCase(), name: v.name, decimals: Number(v.decimals) || 0 }, key);
        props.onDone();
      })}>
        <Field label="کد سه‌حرفی (مثل GBP)" error={f.errors.code}><Input value={f.values.code} onChange={(v) => f.set('code', v)} dir="ltr" /></Field>
        <Field label="نام" error={f.errors.name}><Input value={f.values.name} onChange={(v) => f.set('name', v)} /></Field>
        <Field label="رقم اعشار" error={f.errors.decimals}><Input value={f.values.decimals} onChange={(v) => f.set('decimals', v)} inputMode="numeric" dir="ltr" /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Card>
  );
}
