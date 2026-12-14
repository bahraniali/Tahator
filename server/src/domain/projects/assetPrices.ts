/**
 * Daily prices and quantities of unit-priced assets (decision 0047): finance types the price of the day of a coin, a gram of gold or another
 * unit-priced type; a currency asset takes the currency's rate of the day. A share of such an asset is given by quantity («۳ سکه از ۱۰»).
 *
 * Rules: a price is a new row, never edited; the price used is the newest one on or before the day, and it is «stale» when it is older than today;
 *        the free quantity of an asset counts every share that still holds it (provisional, final, blocked, transferred);
 *        share_bp of a quantity share is the quantity's part of the asset rounded down, except that the last free quantity takes all the free bp,
 *        so the shares of an asset always sum to exactly 100% when it is all given.
 * Never: prices an appraisal type from here; lets anyone without prices.write add a price; gives more quantity than is free.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm, today } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { isValidRials, FULL_SHARE_BP } from '../../../../shared/money.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HELD = ['provisional', 'final', 'blocked', 'transferred'];

export interface PriceOfDay { id: number; source: 'price' | 'rate'; priceRials: number; day: string; stale: boolean }

/** Adds finance's price of the day for a unit-priced asset type (one unit of its measure, in rials). */
export async function setAssetPrice(deps: Deps, actor: Actor, typeId: number, input: { priceRials: number; day?: string; note?: string }): Promise<number> {
  requirePerm(actor, 'prices.write');
  const t = await deps.db.q.selectFrom('asset_types').select(['valuation', 'name']).where('id', '=', typeId).executeTakeFirst();
  if (!t) throw new NotFound('نوع دارایی پیدا نشد.');
  ensure(t.valuation === 'unit_price', 'قیمت روز فقط برای دارایی‌هایی است که با قیمت واحد سنجیده می‌شوند.', 'typeId');
  ensure(isValidRials(input.priceRials) && input.priceRials > 0, 'قیمت را وارد کنید.', 'priceRials');
  const day = input.day || today(deps);
  ensure(DAY.test(day) && day <= today(deps), 'روز قیمت درست نیست (آینده نمی‌شود).', 'day');
  const note = input.note?.trim() || null;
  ensure(!note || note.length <= 200, 'منبع حداکثر ۲۰۰ حرف.', 'note');
  const id = idOf(await deps.db.q.insertInto('asset_prices').values({
    type_id: typeId, day, price_rials: input.priceRials, note, created_by: actor.userId, created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
  await audit(deps, actor, 'asset_price.set', 'asset_type', typeId, { day, priceRials: input.priceRials });
  return id;
}

/** The newest price of one unit of a type on or before the day (default today): its own price, or the currency rate for a currency type. */
export async function priceOfDay(deps: Deps, typeId: number, day = today(deps)): Promise<PriceOfDay | null> {
  const t = await deps.db.q.selectFrom('asset_types').select(['valuation', 'currency_code']).where('id', '=', typeId).executeTakeFirst();
  if (!t) return null;
  if (t.valuation === 'unit_price') {
    const p = await deps.db.q.selectFrom('asset_prices').select(['id', 'price_rials', 'day']).where('type_id', '=', typeId).where('day', '<=', day)
      .orderBy('day', 'desc').orderBy('id', 'desc').limit(1).executeTakeFirst();
    return p ? { id: p.id, source: 'price', priceRials: p.price_rials, day: p.day, stale: p.day < day } : null;
  }
  if (t.valuation === 'fx_rate' && t.currency_code) {
    const r = await deps.db.q.selectFrom('currency_rates').select(['id', 'rate_rials', 'day']).where('code', '=', t.currency_code).where('day', '<=', day)
      .orderBy('day', 'desc').orderBy('id', 'desc').limit(1).executeTakeFirst();
    return r ? { id: r.id, source: 'rate', priceRials: r.rate_rials, day: r.day, stale: r.day < day } : null;
  }
  return null;
}

/** The last few prices of a unit-priced type, newest first (for the settings page). */
export async function recentAssetPrices(deps: Deps, typeId: number) {
  return deps.db.q.selectFrom('asset_prices').select(['id', 'price_rials as priceRials', 'day', 'note']).where('type_id', '=', typeId)
    .orderBy('day', 'desc').orderBy('id', 'desc').limit(6).execute();
}

/** Whether an asset is given by quantity: it has a quantity and its type is priced per unit or by a currency rate. */
export async function quantityAsset(deps: Deps, assetId: number): Promise<{ totalX100: number; typeId: number; unit: string } | null> {
  const a = await deps.db.q.selectFrom('assets as a').innerJoin('asset_types as t', 't.id', 'a.type_id')
    .select(['a.quantity_x100', 't.id as typeId', 't.valuation', 't.measure_unit']).where('a.id', '=', assetId).executeTakeFirst();
  if (!a || !a.quantity_x100 || (a.valuation !== 'unit_price' && a.valuation !== 'fx_rate')) return null;
  return { totalX100: a.quantity_x100, typeId: a.typeId, unit: a.measure_unit };
}

/** The quantity (x100) of an asset that no share holds yet. A share without a quantity (older rows) holds its bp part of the total. */
export async function freeQuantityX100(deps: Deps, assetId: number, totalX100: number): Promise<number> {
  const r = await deps.db.q.selectFrom('asset_shares')
    .select(sql<number>`COALESCE(SUM(COALESCE(quantity_x100, ROUND(share_bp * ${totalX100} / ${FULL_SHARE_BP}))), 0)`.as('s'))
    .where('asset_id', '=', assetId).where('status', 'in', HELD).executeTakeFirstOrThrow();
  return Math.max(0, totalX100 - Number(r.s));
}

/** The bp a quantity takes: its part rounded down, or all the free bp when it is the last free quantity. */
export function quantityToBp(qtyX100: number, totalX100: number, freeX100: number, freeBp: number): number {
  if (qtyX100 >= freeX100) return freeBp;
  return Math.max(1, Math.floor((qtyX100 * FULL_SHARE_BP) / totalX100));
}

/** Rials of a quantity at a unit price (rounded to the rial). */
export function quantityValue(qtyX100: number, unitPriceRials: number): number {
  return Math.round((qtyX100 * unitPriceRials) / 100);
}
