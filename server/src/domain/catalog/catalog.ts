/**
 * Supplier catalog: goods, services, and packages that combine both (for example HVAC = equipment + installation + commissioning).
 * An item's name comes from the category table in Settings (decision 0046): the item («میلگرد») and, if given, its spec («سایز ۱۴»);
 * an item is taken off a supplier's catalog (and put back) instead of being deleted, and both show on the supplier's page.
 *
 * Rules: a package keeps goods and service lines separate, each with its own price, because tax and evidence differ;
 * the package price is the sum of its lines.
 * A supplier or service provider on the portal adds and takes off its own items (decision 0048); its new items wait «منتظر بررسی» and
 * are not offered in a deal or matched until a staff member approves them (review.ts); its prices never feed the price list.
 * Never: lets a party actor edit another supplier's offering.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { sql } from 'kysely';
import { assertParty } from '../parties/parties.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { mapAsync } from '../../lib/async.ts';
import { idOf } from '../../db/db.ts';
import { resolveCategory } from './categories.ts';

export interface OfferingLineInput { lineKind: 'goods' | 'service'; title: string; priceRials: number }

/** Staff need catalog.write (their items are approved at once); a party writes only its own items, which wait for review. */
async function catalogWriter(deps: Deps, actor: Actor, supplierPartyId: number): Promise<'ok' | 'pending'> {
  if (actor.kind === 'staff') { requirePerm(actor, 'catalog.write'); return 'ok'; }
  if (!actor.partyId) throw new Forbidden();
  if (supplierPartyId !== actor.partyId) throw new NotFound();
  const r = await deps.db.q.selectFrom('party_roles').select('role').where('party_id', '=', actor.partyId).where('role', 'in', ['supplier', 'service_provider']).executeTakeFirst();
  if (!r) throw new Forbidden('کاتالوگ برای تأمین‌کننده‌ها و پیمانکارهای خدمات است.');
  return 'pending';
}

/** Adds an offering; for a package, the lines are required and the prices are summed. */
export async function createOffering(deps: Deps, actor: Actor, input: { supplierPartyId: number; categoryId?: number | null; category?: string; title?: string; spec?: string; kind: 'goods' | 'service' | 'package'; unit?: string; cashPriceRials?: number; barterPriceRials?: number; monthlyCapacity?: number; region?: string; lines?: OfferingLineInput[] }): Promise<number> {
  const review = await catalogWriter(deps, actor, input.supplierPartyId);
  await assertParty(deps, input.supplierPartyId, 'supplierPartyId');
  const cat = await resolveCategory(deps, input);
  const spec = input.spec?.trim().slice(0, 120);
  const title = input.title?.trim() || (spec ? `${cat.name}، ${spec}` : cat.name);
  ensure(title.length >= 2, 'عنوان را بنویسید.', 'title');
  ensure(['goods', 'service', 'package'].includes(input.kind), 'نوع را انتخاب کنید.', 'kind');
  const lines = input.lines ?? [];
  if (input.kind === 'package') {
    ensure(lines.length >= 2 && lines.some((l) => l.lineKind === 'goods') && lines.some((l) => l.lineKind === 'service'), 'بسته باید دست‌کم یک قلم کالا و یک قلم خدمت داشته باشد.', 'lines');
  }
  for (const l of lines) ensure(isValidRials(l.priceRials) && l.priceRials > 0 && l.title.trim(), 'قیمت و عنوان هر قلم را درست وارد کنید.', 'lines');
  const sum = lines.reduce((s, l) => s + l.priceRials, 0);
  const cash = input.kind === 'package' ? sum : input.cashPriceRials ?? null;
  const barter = input.barterPriceRials ?? cash;
  if (cash != null) ensure(isValidRials(cash), 'قیمت نقدی درست نیست.', 'cashPriceRials');
  if (barter != null) ensure(isValidRials(barter), 'قیمت تهاتری درست نیست.', 'barterPriceRials');
  return deps.db.tx(async () => {
    const id = idOf(await deps.db.q.insertInto('offerings').values({
      supplier_party_id: input.supplierPartyId, category: cat.name, category_id: cat.id, title, kind: input.kind, unit: input.unit ?? null,
      cash_price_rials: cash, barter_price_rials: barter, monthly_capacity: input.monthlyCapacity ?? null, region: input.region ?? null, created_at: nowIso(deps),
      review_status: review, created_by: actor.userId,
    }).executeTakeFirstOrThrow());
    if (lines.length) await deps.db.q.insertInto('offering_lines').values(lines.map((l) => ({ offering_id: id, line_kind: l.lineKind, title: l.title.trim(), price_rials: l.priceRials }))).execute();
    await audit(deps, actor, 'offering.create', 'offering', id);
    return id;
  });
}

/** Lists offerings with supplier name, the group they belong to (the top category) and lines; taken-off ones only when asked (supplier page). */
export async function listOfferings(deps: Deps, actor: Actor, filter: { category?: string; supplierPartyId?: number; includeInactive?: boolean } = {}) {
  if (actor.kind === 'party') filter = { ...filter, supplierPartyId: actor.partyId ?? -1 };
  else requirePerm(actor, 'cases.read');
  let q = deps.db.q.selectFrom('offerings as o').innerJoin('parties as s', 's.id', 'o.supplier_party_id')
    .leftJoin('categories as c', 'c.id', 'o.category_id').leftJoin('categories as g', 'g.id', 'c.parent_id')
    .select(['o.id', 'o.supplier_party_id as supplierPartyId', 's.name as supplierName', 'o.category', 'o.category_id as categoryId', 'o.title', 'o.kind', 'o.unit',
      'o.cash_price_rials as cashPriceRials', 'o.barter_price_rials as barterPriceRials', 'o.monthly_capacity as monthlyCapacity', 'o.region', 'o.active', 'o.review_status as reviewStatus', 'o.review_note as reviewNote',
      sql<string>`COALESCE(g.name, c.name, o.category)`.as('groupName'), sql<number>`COALESCE(g.sort, c.sort, 999)`.as('groupSort')]);
  if (!filter.includeInactive) q = q.where('o.active', '=', 1);
  if (filter.category) q = q.where('o.category', '=', filter.category);
  if (filter.supplierPartyId) q = q.where('o.supplier_party_id', '=', filter.supplierPartyId);
  const rows = await q.orderBy(sql`COALESCE(g.sort, c.sort, 999)`).orderBy('o.category').orderBy('o.title').execute();
  return mapAsync(rows, async ({ groupSort: _s, ...r }) => ({ ...r, active: !!r.active, lines: await offeringLines(deps, r.id) }));
}

/** Takes an item off a supplier's catalog, or puts it back; old deals and prices keep pointing at it. */
export async function setOfferingActive(deps: Deps, actor: Actor, id: number, active: boolean): Promise<void> {
  const o = await deps.db.q.selectFrom('offerings').select(['id', 'supplier_party_id']).where('id', '=', id).executeTakeFirst();
  if (!o || (actor.kind === 'party' && o.supplier_party_id !== actor.partyId)) throw new NotFound('این قلم پیدا نشد.');
  await catalogWriter(deps, actor, o.supplier_party_id);
  await deps.db.q.updateTable('offerings').set({ active: active ? 1 : 0 }).where('id', '=', id).execute();
  await audit(deps, actor, active ? 'offering.restore' : 'offering.remove', 'offering', id, { partyId: o.supplier_party_id });
}

/** The goods and service lines of one offering. */
export async function offeringLines(deps: Deps, offeringId: number) {
  return (await deps.db.q.selectFrom('offering_lines').select(['id', 'line_kind as lineKind', 'title', 'price_rials as priceRials'])
    .where('offering_id', '=', offeringId).orderBy('id').execute()) as { id: number; lineKind: 'goods' | 'service'; title: string; priceRials: number }[];
}
