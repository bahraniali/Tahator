/**
 * The case's «پیش‌فاکتور» tab, built like ordering from a menu: sections of catalog items at finance's price with − / + counters,
 * the party's units as a share slider, cash, and a cart bar that always shows the total and the barter balance.
 *
 * Rules: almost nothing is typed (counts by tap, share by slider, discount by chips); every change goes to the server, which takes the
 *        price and decides whether a discount needs approval; a sent quote is read-only; «تبدیل به معامله» appears once the party accepts.
 * Never: computes a price the server did not give; decides permissions beyond showing buttons.
 */
import { useEffect, useState } from 'react';
import { get, href, post } from '../../lib/api.ts';
import { Badge, Button, Card, cx, Dialog, Empty, ErrorBox, Field, FormError, Input, Money, MoneyInput, Segmented, Select, Skeleton, useForm, useLoad, useToast } from '../../Components/ui.tsx';
import { Icon } from '../../lib/icons.tsx';
import { can, useMe } from '../../main.tsx';
import { navigate } from '../../lib/router.tsx';
import { PROFORMA_STATUS_LABEL, SIDE_LABEL, UI_LABEL } from '../../../../shared/glossary.ts';
import { formatToman } from '../../../../shared/money.ts';
import { showDay } from '../../../../shared/time.ts';
import type { CaseData } from '../CaseShow.tsx';

interface Line { id: number; kind: 'offering' | 'asset' | 'cash'; side: 'give' | 'take'; offeringId: number | null; assetId: number | null; shareBp: number | null; title: string; unit: string | null; qtyX100: number; listPriceRials: number; discountBp: number; maxDiscountBp: number; totalRials: number; overCap: boolean; options: string | null; optionIds: number[] }
export interface Proforma { id: number; caseId: number; partyId: number; partyName: string; priceMode: string; status: string; validUntil: string | null; body: string | null; sha256: string | null; rejectReason: string | null; mine: boolean; lines: Line[]; giveRials: number; takeRials: number; balanceRials: number }
interface MenuItem { id: number; title: string; kind: string; unit: string | null; section: string; supplierName: string; priceRials: number | null; maxDiscountBp: number; photoId: number | null; options: MenuOption[] }
interface MenuOption { id: number; groupName: string; label: string; deltaBp: number }
interface Menu { priceMode: string; items: MenuItem[]; assets: { id: number; title: string; kind: string; baseValueRials: number; freeBp: number }[] }
interface Row { id: number; status: string; partyName: string; giveRials: number; takeRials: number; validUntil: string | null }

const fa = (n: number, d = 2) => n.toLocaleString('fa-IR', { maximumFractionDigits: d });
const TONE: Record<string, 'neutral' | 'ok' | 'warn' | 'bad' | 'brand'> = { draft: 'brand', needs_approval: 'warn', sent: 'brand', accepted: 'ok', rejected: 'bad', withdrawn: 'neutral', converted: 'ok' };

export function ProformaPanel(props: { c: CaseData; onChange: () => void }) {
  const me = useMe();
  const list = useLoad(() => get<Row[]>('proformas.ofCase', { id: props.c.id }), [props.c.id]);
  const [open, setOpen] = useState<number | null>(null);
  const [making, setMaking] = useState(false);
  if (open) return <ProformaView id={open} c={props.c} onBack={() => { setOpen(null); list.reload(); }} onChange={props.onChange} />;
  if (list.error) return <ErrorBox message={list.error} retry={list.reload} />;
  if (!list.data) return <Skeleton lines={3} />;
  return (
    <div className="space-y-3">
      {can(me, 'deals.write') && props.c.status === 'active' && (making
        ? <NewProforma c={props.c} onClose={() => setMaking(false)} onDone={(id) => { setMaking(false); setOpen(id); }} />
        : <Button onClick={() => setMaking(true)}><Icon of="cart" />پیش‌فاکتور تازه</Button>)}
      {list.data.length === 0 ? <Empty icon="cart" title="هنوز پیش‌فاکتوری نیست" /> : list.data.map((r) => (
        <button key={r.id} type="button" onClick={() => setOpen(r.id)} className="press block w-full rounded-card border border-line bg-surface p-4 text-start">
          <div className="flex items-center justify-between gap-2"><b>{r.partyName}</b><Badge tone={TONE[r.status]}>{PROFORMA_STATUS_LABEL[r.status]}</Badge></div>
          <p className="mt-1 text-sm text-muted">{formatToman(r.giveRials)}{r.takeRials ? ` در برابر ${formatToman(r.takeRials)}` : ''}{r.validUntil ? ` · تا ${showDay(r.validUntil)}` : ''}</p>
        </button>
      ))}
    </div>
  );
}

function NewProforma(props: { c: CaseData; onClose: () => void; onDone: (id: number) => void }) {
  const first = props.c.parties.find((p) => p.side !== 'supplier' && p.side !== 'platform') ?? props.c.parties[0];
  const f = useForm({ partyId: first ? String(first.partyId) : '', priceMode: props.c.kind === 'purchase' ? 'cash' : 'barter' });
  return (
    <Card title="پیش‌فاکتور تازه">
      <form className="space-y-3" onSubmit={f.submit(async (v, key) => { const r = await post<{ id: number }>('proformas.create', { id: props.c.id }, { partyId: Number(v.partyId), priceMode: v.priceMode }, key); props.onDone(r.id); })}>
        <Field label="برای" error={f.errors.partyId}><Select value={f.values.partyId} onChange={(v) => f.set('partyId', v)} placeholder={UI_LABEL.choose} options={props.c.parties.map((p) => ({ value: String(p.partyId), label: `${p.name} (${SIDE_LABEL[p.side] ?? p.side})` }))} /></Field>
        <Field label="قیمت"><Select value={f.values.priceMode} onChange={(v) => f.set('priceMode', v)} options={[{ value: 'barter', label: 'تهاتری' }, { value: 'cash', label: 'نقدی' }]} /></Field>
        <FormError message={f.errors.form} />
        <div className="flex gap-2"><Button type="submit" busy={f.busy}>باز کردن منو</Button><Button variant="secondary" onClick={props.onClose}>{UI_LABEL.close}</Button></div>
      </form>
    </Card>
  );
}

function ProformaView(props: { id: number; c: CaseData; onBack: () => void; onChange: () => void }) {
  const me = useMe();
  const toast = useToast();
  const q = useLoad(() => get<Proforma>('proformas.show', { id: props.id }), [props.id]);
  const [busy, setBusy] = useState(false);
  if (q.error) return <ErrorBox message={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton lines={6} />;
  const p = q.data;
  const act = async (name: 'proformas.send' | 'proformas.approve' | 'proformas.withdraw' | 'proformas.convert', ok: string) => {
    setBusy(true);
    try {
      const r = await post<{ status?: string }>(name, { id: p.id }, {});
      toast({ tone: 'ok', text: r.status === 'needs_approval' ? 'تخفیف بیش از سقف است؛ برای تأیید مالی رفت.' : ok });
      q.reload(); props.onChange();
      if (name === 'proformas.convert') navigate(`/cases/${props.c.id}?tab=deal`, true);
    } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const editable = (p.status === 'draft' || p.status === 'needs_approval') && can(me, 'deals.write');
  return (
    <div className="space-y-3 pb-32">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="min-h-11 text-sm text-brand" onClick={props.onBack}>← همهٔ پیش‌فاکتورها</button>
        <Badge tone={TONE[p.status]}>{PROFORMA_STATUS_LABEL[p.status]}</Badge>
      </div>
      <h2 className="text-lg font-bold">برای {p.partyName} · قیمت {p.priceMode === 'cash' ? 'نقدی' : 'تهاتری'}</h2>
      {p.status === 'rejected' && p.rejectReason && <p className="rounded-ctl bg-bad-soft p-3 text-sm text-bad">دلیل رد: {p.rejectReason}</p>}
      {editable ? <MenuBoard p={p} onChange={q.reload} /> : p.body && <pre className="whitespace-pre-wrap rounded-card border border-line bg-surface p-4 font-sans text-sm leading-7">{p.body}</pre>}
      <div className="flex flex-wrap gap-2">
        {p.status === 'needs_approval' && !p.mine && can(me, 'prices.write') && <Button busy={busy} onClick={() => void act('proformas.approve', 'تخفیف تأیید و پیش‌فاکتور فرستاده شد.')}>تأیید تخفیف و فرستادن</Button>}
        {p.status === 'accepted' && can(me, 'deals.write') && <Button busy={busy} onClick={() => void act('proformas.convert', 'اقلام به معامله اضافه شد.')}>تبدیل به معامله</Button>}
        {['draft', 'needs_approval', 'sent'].includes(p.status) && can(me, 'deals.write') && <Button variant="ghost" disabled={busy} onClick={() => void act('proformas.withdraw', 'پس گرفته شد.')}>پس گرفتن</Button>}
      </div>
      {editable && <CartBar p={p} busy={busy} onSend={() => void act('proformas.send', 'پیش‌فاکتور برای طرف فرستاده شد.')} onChange={q.reload} />}
    </div>
  );
}

const TABS = [{ key: 'goods', label: 'کالا' }, { key: 'service', label: 'خدمات' }, { key: 'package', label: 'بسته' }, { key: 'asset', label: 'واحد و ملک' }, { key: 'cash', label: 'نقد' }];

function MenuBoard(props: { p: Proforma; onChange: () => void }) {
  const menu = useLoad(() => get<Menu>('proformas.menu', { id: props.p.id }), [props.p.id]);
  const [tab, setTab] = useState('goods');
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState<MenuItem | null>(null);
  const toast = useToast();
  const setLine = async (body: Record<string, unknown>) => {
    try { await post('proformas.line', { id: props.p.id }, body); props.onChange(); }
    catch (e) { toast({ tone: 'bad', text: (e as Error).message }); }
  };
  if (menu.error) return <ErrorBox message={menu.error} retry={menu.reload} />;
  if (!menu.data) return <Skeleton lines={6} />;
  const inCart = new Map(props.p.lines.filter((l) => l.offeringId && !l.optionIds.length).map((l) => [l.offeringId!, l]));
  const withOptions = (id: number) => props.p.lines.filter((l) => l.offeringId === id && l.optionIds.length).reduce((s, l) => s + l.qtyX100 / 100, 0);
  const items = menu.data.items.filter((i) => i.kind === tab && (!search || `${i.title} ${i.section} ${i.supplierName}`.includes(search)));
  const sections = [...new Set(items.map((i) => i.section))];
  return (
    <div className="space-y-3">
      <Segmented label="بخش منو" active={tab} onChange={setTab} options={TABS} />
      {tab !== 'asset' && tab !== 'cash' && <Input type="search" value={search} onChange={setSearch} placeholder="جستجو در منو" />}
      {tab === 'asset' ? <AssetShares menu={menu.data} p={props.p} onSet={(assetId, shareBp) => void setLine({ kind: 'asset', assetId, shareBp })} />
        : tab === 'cash' ? <CashLine onAdd={(side, amountRials) => void setLine({ kind: 'cash', side, amountRials })} />
        : items.length === 0 ? <Empty icon="catalog" title="در این بخش چیزی نیست" />
        : sections.map((s) => (
          <section key={s}>
            <h3 className="mb-2 text-sm font-bold text-muted">{s}</h3>
            <div className="grid gap-2 md:grid-cols-2">
              {items.filter((i) => i.section === s).map((i) => i.options.length
                ? <MenuCard key={i.id} i={i} count={withOptions(i.id)} onPick={() => setPicking(i)} />
                : <MenuCard key={i.id} i={i} line={inCart.get(i.id)} onQty={(qty) => void setLine({ kind: 'offering', offeringId: i.id, qty, discountBp: inCart.get(i.id)?.discountBp ?? 0 })} />)}
            </div>
          </section>
        ))}
      {picking && <OptionsDialog i={picking} onClose={() => setPicking(null)} onAdd={async (optionIds) => { await setLine({ kind: 'offering', offeringId: picking.id, qty: 1 + (props.p.lines.find((l) => l.offeringId === picking.id && l.optionIds.join() === [...optionIds].sort((a, b) => a - b).join())?.qtyX100 ?? 0) / 100, optionIds }); setPicking(null); }} />}
    </div>
  );
}

/** Picks one option per group for an item; the price shown follows the picks. */
function OptionsDialog(props: { i: MenuItem; onClose: () => void; onAdd: (optionIds: number[]) => Promise<void> }) {
  const groups = [...new Set(props.i.options.map((o) => o.groupName))];
  const [pick, setPick] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const delta = Object.values(pick).reduce((s, id) => s + (props.i.options.find((o) => o.id === id)?.deltaBp ?? 0), 0);
  const price = props.i.priceRials != null ? Math.round((props.i.priceRials * (10000 + delta)) / 10000) : null;
  return (
    <Dialog open title={props.i.title} onClose={props.onClose}>
      <div className="space-y-3">
        {groups.map((g) => (
          <div key={g} role="radiogroup" aria-label={g}>
            <p className="mb-1 text-sm font-semibold">{g}</p>
            <div className="flex flex-wrap gap-2">
              {props.i.options.filter((o) => o.groupName === g).map((o) => (
                <button key={o.id} type="button" role="radio" aria-checked={pick[g] === o.id} onClick={() => setPick((x) => { const n = { ...x }; if (n[g] === o.id) delete n[g]; else n[g] = o.id; return n; })}
                  className={cx('press min-h-11 rounded-ctl border px-3 text-sm', pick[g] === o.id ? 'border-brand bg-brand-soft text-brand' : 'border-line')}>
                  {o.label}{o.deltaBp ? ` (${o.deltaBp > 0 ? '+' : '−'}${fa(Math.abs(o.deltaBp) / 100)}٪)` : ''}
                </button>
              ))}
            </div>
          </div>
        ))}
        {price != null && <p className="text-sm">قیمت: {formatToman(price)}{props.i.unit ? ` / ${props.i.unit}` : ''}</p>}
        <Button busy={busy} onClick={async () => { setBusy(true); try { await props.onAdd(Object.values(pick)); } finally { setBusy(false); } }}>گذاشتن در سبد</Button>
      </div>
    </Dialog>
  );
}

function MenuCard(props: { i: MenuItem; line?: Line; onQty?: (qty: number) => void; count?: number; onPick?: () => void }) {
  const qty = props.onPick ? props.count ?? 0 : props.line ? props.line.qtyX100 / 100 : 0;
  const priced = props.i.priceRials != null;
  return (
    <div data-menu-item={props.i.title} className={cx('flex items-center gap-3 rounded-card border bg-surface p-3', qty ? 'border-brand' : 'border-line')}>
      {props.i.photoId ? <img src={href('documents.download', { id: props.i.photoId })} alt="" loading="lazy" className="size-16 shrink-0 rounded-ctl object-cover" /> : <span className="grid size-16 shrink-0 place-items-center rounded-ctl bg-sunken text-muted"><Icon of="catalog" /></span>}
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{props.i.title}{props.i.kind === 'package' && <Badge tone="brand">بسته</Badge>}</p>
        <p className="text-xs text-muted">{props.i.supplierName}</p>
        <p className="mt-1 text-sm">{priced ? <>{formatToman(props.i.priceRials!)}{props.i.unit ? ` / ${props.i.unit}` : ''}</> : <span className="text-warn">قیمت ندارد</span>}</p>
      </div>
      {priced && props.onPick ? (
        <button type="button" aria-label={`افزودن ${props.i.title}`} className="press flex min-h-11 items-center gap-1 rounded-ctl bg-brand px-3 text-on-brand" onClick={props.onPick}><Icon of="add" />{qty ? fa(qty) : 'گزینه‌ها'}</button>
      ) : priced && props.onQty && (qty ? (
        <div className="flex items-center gap-1">
          <button type="button" aria-label="یکی کمتر" className="press grid size-11 place-items-center rounded-ctl border border-line" onClick={() => props.onQty!(Math.max(0, qty - 1))}><Icon of="minus" /></button>
          <span className="min-w-8 text-center font-bold">{fa(qty)}</span>
          <button type="button" aria-label="یکی بیشتر" className="press grid size-11 place-items-center rounded-ctl border border-brand text-brand" onClick={() => props.onQty!(qty + 1)}><Icon of="add" /></button>
        </div>
      ) : <button type="button" aria-label={`افزودن ${props.i.title}`} className="press grid size-11 place-items-center rounded-ctl bg-brand text-on-brand" onClick={() => props.onQty!(1)}><Icon of="add" /></button>)}
    </div>
  );
}

function AssetShares(props: { menu: Menu; p: Proforma; onSet: (assetId: number, shareBp: number) => void }) {
  if (!props.menu.assets.length) return <Empty icon="projects" title={`${props.p.partyName} دارایی ثبت‌شده ندارد`} />;
  return <div className="space-y-2">{props.menu.assets.map((a) => <AssetRow key={a.id} a={a} line={props.p.lines.find((l) => l.assetId === a.id)} onSet={(bp) => props.onSet(a.id, bp)} />)}</div>;
}

function AssetRow(props: { a: Menu['assets'][number]; line?: Line; onSet: (bp: number) => void }) {
  const [bp, setBp] = useState(props.line?.shareBp ?? 0);
  const max = props.a.freeBp + (props.line?.shareBp ?? 0);
  return (
    <Card>
      <div className="flex items-center justify-between gap-2"><b>{props.a.title}</b><span className="text-xs text-muted">آزاد {fa(max / 100)}٪</span></div>
      <input type="range" aria-label={`سهم از ${props.a.title}`} className="mt-3 w-full accent-[var(--color-brand)]" min={0} max={max} step={100} value={bp} onChange={(e: { target: HTMLInputElement }) => setBp(Number(e.target.value))} />
      <div className="mt-2 flex items-center justify-between gap-2 text-sm">
        <span>{fa(bp / 100)}٪ · {formatToman(Math.round((props.a.baseValueRials * bp) / 10000))}</span>
        <Button variant="secondary" disabled={bp === (props.line?.shareBp ?? 0)} onClick={() => props.onSet(bp)}>{bp ? 'گذاشتن در سبد' : 'برداشتن'}</Button>
      </div>
    </Card>
  );
}

function CashLine(props: { onAdd: (side: 'give' | 'take', amountRials: number) => void }) {
  const [side, setSide] = useState<'give' | 'take'>('take');
  const [amount, setAmount] = useState<number | null>(null);
  return (
    <Card>
      <Field label="کی می‌پردازد؟"><Select value={side} onChange={(v) => setSide(v as 'take')} options={[{ value: 'take', label: 'طرف می‌پردازد' }, { value: 'give', label: 'ما می‌پردازیم' }]} /></Field>
      <Field label="مبلغ"><MoneyInput rials={amount} onChange={setAmount} /></Field>
      <Button className="mt-2" disabled={!amount} onClick={() => { if (amount) props.onAdd(side, amount); setAmount(null); }}>گذاشتن در سبد</Button>
    </Card>
  );
}

function CartBar(props: { p: Proforma; busy: boolean; onSend: () => void; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const p = props.p;
  const balanced = p.takeRials > 0 && p.balanceRials === 0;
  // the cart bar takes the place of the round «+ جدید» button while it is on screen
  useEffect(() => { document.documentElement.dataset.cartbar = '1'; return () => { delete document.documentElement.dataset.cartbar; }; }, []);
  return (
    <>
      <div className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-30 mx-auto w-[min(40rem,94vw)] md:bottom-4">
        <div className="flex items-center gap-3 rounded-card border border-line bg-surface p-3 shadow-xl">
          <button type="button" className="press flex min-h-11 flex-1 items-center gap-2 text-start" onClick={() => setOpen(true)} aria-label="سبد">
            <span className="relative"><Icon of="cart" /><span className="absolute -end-2 -top-2 grid size-5 place-items-center rounded-full bg-brand text-[11px] text-on-brand">{fa(p.lines.length, 0)}</span></span>
            <span className="min-w-0">
              <b className="block">{formatToman(p.giveRials)}</b>
              {p.takeRials > 0 && <span className={cx('block text-xs', balanced ? 'text-ok' : 'text-warn')}>{balanced ? 'تراز است' : `در برابر ${formatToman(p.takeRials)} · ${p.balanceRials > 0 ? 'طرف' : 'ما'} ${formatToman(Math.abs(p.balanceRials))} بدهکار`}</span>}
            </span>
          </button>
          <Button busy={props.busy} disabled={!p.lines.some((l) => l.side === 'give')} onClick={props.onSend}>فرستادن</Button>
        </div>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="سبد">
        <Cart p={p} onChange={props.onChange} />
        <Button variant="secondary" className="mt-3" onClick={() => setOpen(false)}>{UI_LABEL.close}</Button>
      </Dialog>
    </>
  );
}

function Cart(props: { p: Proforma; onChange: () => void }) {
  const toast = useToast();
  const send = async (fn: () => Promise<unknown>) => { try { await fn(); props.onChange(); } catch (e) { toast({ tone: 'bad', text: (e as Error).message }); } };
  if (!props.p.lines.length) return <Empty icon="cart" title="سبد خالی است" />;
  return (
    <ul className="space-y-2">
      {props.p.lines.map((l) => (
        <li key={l.id} className="rounded-ctl border border-line p-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-semibold">{l.title}</p>
              {l.options && <p className="text-xs">{l.options}</p>}
              <p className="text-xs text-muted">{l.side === 'take' ? 'طرف می‌دهد' : 'طرف می‌گیرد'}{l.kind === 'offering' ? ` · ${fa(l.qtyX100 / 100)} × ${formatToman(l.listPriceRials)}` : ''}</p>
            </div>
            <Money rials={l.totalRials} />
          </div>
          {l.kind === 'offering' && (
            <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="تخفیف">
              {[0, l.maxDiscountBp, l.maxDiscountBp + 500].filter((d, i, a) => a.indexOf(d) === i && d <= 5000).map((d) => (
                <button key={d} type="button" aria-pressed={l.discountBp === d} onClick={() => void send(() => post('proformas.line', { id: props.p.id }, { kind: 'offering', offeringId: l.offeringId, qty: l.qtyX100 / 100, discountBp: d, optionIds: l.optionIds }))}
                  className={cx('press min-h-11 rounded-ctl border px-3 text-sm', l.discountBp === d ? 'border-brand bg-brand-soft text-brand' : 'border-line')}>
                  {d === 0 ? 'بی‌تخفیف' : `${fa(d / 100)}٪`}{d > l.maxDiscountBp ? ' (تأیید مالی)' : ''}
                </button>
              ))}
              {l.overCap && <Badge tone="warn">بیش از سقف</Badge>}
            </div>
          )}
          <button type="button" className="mt-1 min-h-11 text-sm text-bad" onClick={() => void send(() => post('proformas.removeLine', { id: l.id }, {}))}>برداشتن</button>
        </li>
      ))}
    </ul>
  );
}
