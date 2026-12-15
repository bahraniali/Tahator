/**
 * Finance's price list (Settings → «فهرست قیمت»): a dated cash and barter price for each catalog item, with the largest discount a
 * broker may give without approval.
 *
 * Rules: a price is a new row from a day (optionally until a day), never an edit, so an old quote keeps the price it was made with;
 * the price in force on a day is the newest row that covers it; prices are integer rials within the cap; only prices.write sets them.
 * A price may be in a foreign currency (0026): kept in cents and turned into rials at each day's rate.
 * Never: falls back to a supplier's own catalog price as if finance had set it (the list shows «قیمت ندارد» instead).
 */
import { audit, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { idOf } from '../../db/db.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { getCurrency, rateOn, toRials } from '../ledger/currencies.ts';

export interface PriceNow { offeringId: number; priceId: number; cashPriceRials: number | null; barterPriceRials: number | null; maxDiscountBp: number; validFrom: string; validUntil: string | null; currency: string | null; cashPriceMinor: number | null; barterPriceMinor: number | null }

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The price in force for each of the given items on a day (default today); items without one are missing from the map. */
export async function pricesOn(deps: Deps, offeringIds: number[], day = today(deps)): Promise<Map<number, PriceNow>> {
  if (!offeringIds.length) return new Map();
  const rows = await deps.db.q.selectFrom('price_list')
    .select(['id', 'offering_id', 'cash_price_rials', 'barter_price_rials', 'max_discount_bp', 'valid_from', 'valid_until', 'currency', 'cash_price_minor', 'barter_price_minor'])
    .where('offering_id', 'in', offeringIds).where('valid_from', '<=', day)
    .where((eb) => eb.or([eb('valid_until', 'is', null), eb('valid_until', '>=', day)]))
    .orderBy('valid_from', 'desc').orderBy('id', 'desc').execute();
  const out = new Map<number, PriceNow>();
  const rates = new Map<string, { rate: number | null; decimals: number }>();
  for (const r of rows) {
    if (out.has(r.offering_id)) continue;
    let cash = r.cash_price_rials;
    let barter = r.barter_price_rials;
    if (r.currency) {
      // a price in a currency is turned into rials at that day's rate; without a rate it has no price yet
      if (!rates.has(r.currency)) rates.set(r.currency, { rate: await rateOn(deps, r.currency, day), decimals: (await getCurrency(deps, r.currency)).decimals });
      const fx = rates.get(r.currency)!;
      if (!fx.rate) continue;
      cash = r.cash_price_minor != null ? toRials(r.cash_price_minor, fx.rate, fx.decimals) : null;
      barter = r.barter_price_minor != null ? toRials(r.barter_price_minor, fx.rate, fx.decimals) : null;
    }
    out.set(r.offering_id, { offeringId: r.offering_id, priceId: r.id, cashPriceRials: cash, barterPriceRials: barter, maxDiscountBp: r.max_discount_bp, validFrom: r.valid_from, validUntil: r.valid_until,
      currency: r.currency, cashPriceMinor: r.cash_price_minor, barterPriceMinor: r.barter_price_minor });
  }
  return out;
}

/** Every active catalog item with its price today and the last few rows of its history. */
export async function priceList(deps: Deps, actor: Actor) {
  requirePerm(actor, 'cases.read');
  const items = await deps.db.q.selectFrom('offerings as o').innerJoin('parties as s', 's.id', 'o.supplier_party_id')
    .select(['o.id', 'o.title', 'o.kind', 'o.unit', 'o.category', 's.name as supplierName']).where('o.active', '=', 1).where('o.review_status', '=', 'ok')
    .orderBy('o.category').orderBy('o.title').execute();
  const now = await pricesOn(deps, items.map((i) => i.id));
  const hist = items.length ? await deps.db.q.selectFrom('price_list')
    .select(['id', 'offering_id', 'cash_price_rials as cashPriceRials', 'barter_price_rials as barterPriceRials', 'max_discount_bp as maxDiscountBp', 'valid_from as validFrom', 'valid_until as validUntil', 'currency', 'cash_price_minor as cashPriceMinor', 'barter_price_minor as barterPriceMinor'])
    .where('offering_id', 'in', items.map((i) => i.id)).orderBy('valid_from', 'desc').orderBy('id', 'desc').execute() : [];
  return items.map((i) => ({ ...i, price: now.get(i.id) ?? null, history: hist.filter((h) => h.offering_id === i.id).slice(0, 5).map(({ offering_id: _, ...h }) => h) }));
}

/** Adds a price row for an item. */
export async function setPrice(deps: Deps, actor: Actor, offeringId: number, input: { cashPriceRials?: number | null; barterPriceRials?: number | null; maxDiscountBp: number; validFrom?: string; validUntil?: string | null; currency?: string | null }): Promise<number> {
  requirePerm(actor, 'prices.write');
  // with a currency, the two prices are amounts in its smallest unit (cents), kept as they are and turned into rials on each day
  const cur = input.currency ? await getCurrency(deps, input.currency) : null;
  if (cur) ensure(cur.active, `«${cur.name}» روشن نیست.`, 'currency');
  const cash = input.cashPriceRials ?? null;
  const barter = input.barterPriceRials ?? null;
  ensure(cash != null || barter != null, 'قیمت نقدی یا تهاتری را بنویسید.', 'cashPriceRials');
  ensure(cash == null || (isValidRials(cash) && cash > 0), 'قیمت نقدی درست نیست.', 'cashPriceRials');
  ensure(barter == null || (isValidRials(barter) && barter > 0), 'قیمت تهاتری درست نیست.', 'barterPriceRials');
  ensure(Number.isInteger(input.maxDiscountBp) && input.maxDiscountBp >= 0 && input.maxDiscountBp <= 5000, 'سقف تخفیف بین ۰ تا ۵۰ درصد است.', 'maxDiscountBp');
  const from = input.validFrom || today(deps);
  ensure(DAY.test(from), 'تاریخ شروع درست نیست.', 'validFrom');
  ensure(!input.validUntil || (DAY.test(input.validUntil) && input.validUntil >= from), 'پایان اعتبار باید بعد از شروع باشد.', 'validUntil');
  const o = await deps.db.q.selectFrom('offerings').select('id').where('id', '=', offeringId).executeTakeFirst();
  if (!o) throw new NotFound('این قلم در کاتالوگ نیست.');
  const id = idOf(await deps.db.q.insertInto('price_list').values({
    offering_id: offeringId, cash_price_rials: cur ? null : cash, barter_price_rials: cur ? null : barter, max_discount_bp: input.maxDiscountBp,
    currency: cur?.code ?? null, cash_price_minor: cur ? cash : null, barter_price_minor: cur ? barter : null,
    valid_from: from, valid_until: input.validUntil || null, created_by: actor.userId, created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
  await audit(deps, actor, 'price.set', 'offering', offeringId, { priceId: id });
  return id;
}
