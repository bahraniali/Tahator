/**
 * Settings → «انواع دارایی»: what can come into a barter (apartment, land, car, coin, dollar, rebar…), each with its unit and its own
 * attributes; the manager adds a type or an attribute and switches one off or on (decision 0044).
 *
 * Rules: nothing is deleted or renamed (old assets keep their type and values); switching off hides it from the «دارایی تازه» form,
 *        with «برگرداندن» in the toast; every change goes through the server, which checks settings.write.
 * Never: decides a permission here; shows a type without its unit.
 */
import { useState } from 'react';
import { usePageData } from '../lib/page.ts';
import { post } from '../lib/api.ts';
import { Icon } from '../lib/icons.tsx';
import { Button, Card, cx, DateField, Dialog, ErrorBox, Field, FormError, Input, Money, MoneyInput, PageHeader, Select, Skeleton, useForm, useToast } from '../Components/ui.tsx';
import { can, useMe } from '../main.tsx';
import { showDay } from '../../../shared/time.ts';
import { AttachPicker, AttachedFiles, uploadAll } from '../Components/Attach.tsx';
import { FAMILY_ICON, loadAssetTypes, type AssetAttr, type AssetType } from '../Components/AssetTypes.ts';
import { ASSET_FAMILY_LABEL, ATTR_KIND_LABEL, NAV_LABEL, UI_LABEL, ASSET_VALUATION_LABEL } from '../../../shared/glossary.ts';

export function AssetTypes() {
  const q = usePageData<AssetType[]>('types');
  const [adding, setAdding] = useState(false);
  const reload = () => { void loadAssetTypes(true); q.reload(); };
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  return (
    <div className="space-y-3">
      <PageHeader title={NAV_LABEL.assetTypes} subtitle="هر نوع، واحد و ویژگی‌های خودش را دارد. نوع به‌کاررفته پاک نمی‌شود؛ خاموش کنید تا در فرم دیده نشود."
        actions={<Button onClick={() => setAdding(true)}>نوع تازه</Button>} />
      {adding && <NewType onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
      {!q.data ? <Skeleton lines={6} /> : (
        <div className="grid gap-3 md:grid-cols-2">
          {q.data.map((t) => <TypeCard key={t.id} type={t} onChange={reload} />)}
        </div>
      )}
    </div>
  );
}

function TypeCard(props: { type: AssetType; onChange: () => void }) {
  const t = props.type;
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const toggleType = async () => {
    await post('assetTypes.active', { id: t.id }, { active: !t.active });
    toast(t.active
      ? { tone: 'ok', text: `«${t.name}» خاموش شد.`, undo: () => void post('assetTypes.active', { id: t.id }, { active: true }).then(props.onChange) }
      : { tone: 'ok', text: `«${t.name}» روشن شد.` });
    props.onChange();
  };
  const toggleAttr = async (a: AssetAttr) => {
    await post('assetTypes.attrActive', { id: a.id }, { active: !a.active });
    toast(a.active
      ? { tone: 'ok', text: `«${a.label}» خاموش شد.`, undo: () => void post('assetTypes.attrActive', { id: a.id }, { active: true }).then(props.onChange) }
      : { tone: 'ok', text: `«${a.label}» روشن شد.` });
    props.onChange();
  };
  return (
    <Card>
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="flex items-start gap-3">
          <span className={cx('grid size-11 shrink-0 place-items-center rounded-ctl', t.active ? 'bg-brand-soft text-brand' : 'bg-sunken text-muted')}><Icon of={FAMILY_ICON[t.family] ?? 'assetOffer'} size="bar" /></span>
          <div>
            <h2 className={cx('font-bold', !t.active && 'text-muted line-through')}>{t.name}</h2>
            <p className="text-xs text-muted">{ASSET_FAMILY_LABEL[t.family]} · واحد: {t.measureUnit} · ارزش: {ASSET_VALUATION_LABEL[t.valuation]}{t.divisible ? '' : ' · بخش‌نشدنی'}</p>
          </div>
        </div>
        <Button variant="ghost" onClick={() => void toggleType()}>{t.active ? 'خاموش کردن' : 'روشن کردن'}</Button>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={`ویژگی‌های ${t.name}`}>
        {t.attrs.map((a) => (
          <button key={a.id} type="button" aria-pressed={a.active} title={`${ATTR_KIND_LABEL[a.kind]}${a.choices.length ? `: ${a.choices.join('، ')}` : ''}`} onClick={() => void toggleAttr(a)}
            className={cx('press min-h-11 rounded-ctl border px-3 text-sm', a.active ? 'border-line bg-surface text-ink' : 'border-dashed border-line text-muted line-through')}>
            {a.label}{a.required && a.active && <span className="text-bad" aria-label="لازم"> *</span>}
          </button>
        ))}
        {!adding && <button type="button" className="press min-h-11 rounded-ctl border border-dashed border-brand px-3 text-sm font-semibold text-brand" onClick={() => setAdding(true)}>+ ویژگی</button>}
      </div>
      {!t.attrs.length && !adding && <p className="mt-2 text-sm text-muted">ویژگی‌ای ندارد؛ فقط عنوان، مقدار و ارزش پرسیده می‌شود.</p>}
      {adding && <NewAttr type={t} onClose={() => setAdding(false)} onDone={() => { setAdding(false); props.onChange(); }} />}
      {(t.valuation === 'unit_price' || t.valuation === 'fx_rate') && <DailyPrice type={t} onChange={props.onChange} />}
    </Card>
  );
}

function NewAttr(props: { type: AssetType; onClose: () => void; onDone: () => void }) {
  const f = useForm({ label: '', kind: 'text', choices: '', required: false });
  return (
    <form className="mt-3 space-y-2 rounded-card border border-line bg-sunken p-3" onSubmit={f.submit(async (v, key) => {
      await post('assetTypes.attr', { id: props.type.id }, { label: v.label, kind: v.kind, choices: v.kind === 'choice' ? v.choices : undefined, required: v.required }, key);
      props.onDone();
    })}>
      <p className="text-sm font-semibold">ویژگی تازه برای «{props.type.name}»</p>
      <Field label="نام ویژگی" error={f.errors.label}><Input value={f.values.label} onChange={(v) => f.set('label', v)} placeholder="مثل: رنگ، سال ساخت" /></Field>
      <Field label="نوع پاسخ" error={f.errors.kind}><Select value={f.values.kind} onChange={(v) => f.set('kind', v)} options={Object.entries(ATTR_KIND_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
      {f.values.kind === 'choice' && <Field label="گزینه‌ها" hint="با «،» جدا کنید." error={f.errors.choices}><Input value={f.values.choices} onChange={(v) => f.set('choices', v)} placeholder="سفید، مشکی، نقره‌ای" /></Field>}
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={f.values.required} onChange={() => f.set('required', !f.values.required)} />پر کردنش لازم است</label>
      <FormError message={f.errors.form} />
      <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.add}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
    </form>
  );
}

function NewType(props: { onClose: () => void; onDone: () => void }) {
  const f = useForm({ name: '', family: 'commodity', measureUnit: '', valuation: 'unit_price', divisible: true });
  return (
    <Dialog open onClose={props.onClose} title="نوع تازهٔ دارایی">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => {
        await post('assetTypes.add', {}, { name: v.name, family: v.family, measureUnit: v.measureUnit, valuation: v.valuation, divisible: v.divisible }, key);
        props.onDone();
      })}>
        <Field label="نام" error={f.errors.name}><Input value={f.values.name} onChange={(v) => f.set('name', v)} placeholder="مثل: تیرآهن، موتورسیکلت" /></Field>
        <div>
          <p className="mb-1 text-sm font-medium">گروه</p>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="گروه">
            {Object.entries(ASSET_FAMILY_LABEL).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={f.values.family === k} onClick={() => f.set('family', k)}
                className={cx('press flex min-h-14 items-center gap-2 rounded-card border p-3 text-start text-sm', f.values.family === k ? 'border-brand bg-brand-soft font-semibold text-brand' : 'border-line bg-surface')}>
                <Icon of={FAMILY_ICON[k]} size="bar" />{label}
              </button>
            ))}
          </div>
          {f.errors.family && <p className="mt-1 text-sm text-bad" role="alert">{f.errors.family}</p>}
        </div>
        <Field label="واحد اندازه" error={f.errors.measureUnit}><Input value={f.values.measureUnit} onChange={(v) => f.set('measureUnit', v)} placeholder="عدد، متر، گرم، تن" /></Field>
        <Field label="روش ارزش‌گذاری" error={f.errors.valuation}><Select value={f.values.valuation} onChange={(v) => f.set('valuation', v)} options={Object.entries(ASSET_VALUATION_LABEL).map(([value, label]) => ({ value, label }))} /></Field>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={f.values.divisible} onChange={() => f.set('divisible', !f.values.divisible)} />مقدارش می‌تواند اعشاری باشد (مثل ۲٫۵ تن)</label>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Dialog>
  );
}

/**
 * The price of the day of one unit (0047): a unit-priced type (coin, gold…) takes finance's price, typed here with its source;
 * a currency type shows the currency's rate, which is typed on «واحدهای پول». A price older than today is marked.
 */
function DailyPrice(props: { type: AssetType; onChange: () => void }) {
  const t = props.type;
  const me = useMe();
  const [open, setOpen] = useState(false);
  const p = t.price;
  return (
    <div className="mt-3 border-t border-line pt-3 text-sm">
      {p ? <p className={p.stale ? 'text-warn' : ''}>قیمت هر {t.measureUnit}: <Money rials={p.priceRials} /> <span className="text-muted">({showDay(p.day)})</span>{p.stale ? ' — قیمت امروز هنوز ثبت نشده' : ''}</p>
        : <p className="text-muted">قیمت روز هنوز ثبت نشده.</p>}
      {t.valuation === 'fx_rate' && <p className="text-xs text-muted">از نرخ روز {t.currencyCode} در «واحدهای پول».</p>}
      {p && p.source === 'price' && <AttachedFiles ownerType="asset_price" ownerId={p.id} label="منبع قیمت" />}
      {t.valuation === 'unit_price' && can(me, 'prices.write') && (open
        ? <PriceForm type={t} onClose={() => setOpen(false)} onDone={() => { setOpen(false); props.onChange(); }} />
        : <Button variant="secondary" className="mt-2" onClick={() => setOpen(true)}>قیمت امروز</Button>)}
      {(t.prices?.length ?? 0) > 1 && (
        <details className="mt-2">
          <summary className="min-h-11 cursor-pointer py-2 text-muted">قیمت‌های پیشین</summary>
          <ul className="space-y-1">{t.prices!.slice(1).map((h) => <li key={h.id} className="text-muted">{showDay(h.day)}: <Money rials={h.priceRials} />{h.note ? ` · ${h.note}` : ''}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

function PriceForm(props: { type: AssetType; onClose: () => void; onDone: () => void }) {
  const f = useForm({ priceRials: null as number | null, day: '', note: '' });
  const [files, setFiles] = useState<File[]>([]);
  return (
    <form aria-label={`قیمت ${props.type.name}`} className="mt-2 space-y-3 rounded-ctl bg-sunken p-3" onSubmit={f.submit(async (v, key) => {
      const r = await post<{ id: number }>('assetTypes.price', { id: props.type.id }, { priceRials: v.priceRials, day: v.day || undefined, note: v.note || undefined }, key);
      await uploadAll('asset_price', r.id, files, 'rate_source');
      props.onDone();
    })}>
      <Field label={`یک ${props.type.measureUnit} به تومان`} error={f.errors.priceRials}><MoneyInput rials={f.values.priceRials} onChange={(v) => f.set('priceRials', v)} /></Field>
      <Field label="روز" hint="خالی یعنی امروز" error={f.errors.day}><DateField optional value={f.values.day} onChange={(v) => f.set('day', v)} /></Field>
      <Field label="منبع" hint="مثلاً «بازار طلای تهران، ساعت ۱۱»" error={f.errors.note}><Input value={f.values.note} onChange={(v) => f.set('note', v)} /></Field>
      <AttachPicker files={files} onChange={setFiles} label="پیوست منبع قیمت" hint="عکس تابلو یا صفحهٔ سایت." />
      <FormError message={f.errors.form} />
      <div className="flex gap-2"><Button type="submit" busy={f.busy}>{UI_LABEL.save}</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
    </form>
  );
}
