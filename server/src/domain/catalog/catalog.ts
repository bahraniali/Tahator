/**
 * Supplier catalog: goods, services, and packages that combine both (for example HVAC = equipment + installation + commissioning).
 *
 * Rules: a package keeps goods and service lines separate, each with its own price, because tax and evidence differ;
 * the package price is the sum of its lines.
 * Never: lets a party actor edit another supplier's offering.
 */
import type { Actor, Deps } from '../context.ts';
import { audit, nowIso, requirePerm } from '../context.ts';
import { ensure } from '../../lib/errors.ts';
import { assertParty } from '../parties/parties.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { mapAsync } from "../../lib/async.ts";

export interface OfferingLineInput { lineKind: 'goods' | 'service'; title: string; priceRials: number }

/** Adds an offering; for a package, the lines are required and the prices are summed. */
export async function createOffering(deps: Deps, actor: Actor, input: { supplierPartyId: number; category: string; title: string; kind: 'goods' | 'service' | 'package'; unit?: string; cashPriceRials?: number; barterPriceRials?: number; monthlyCapacity?: number; region?: string; lines?: OfferingLineInput[] }): Promise<number> {
  requirePerm(actor, 'catalog.write');
  await assertParty(deps, actor.orgId, input.supplierPartyId, 'supplierPartyId');
  ensure(input.title.trim().length >= 2, 'عنوان را بنویسید.', 'title');
  ensure(input.category.trim().length >= 2, 'دسته را انتخاب کنید.', 'category');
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
  return await deps.db.tx(async () => {
      const id = (await deps.db.run(
            'INSERT INTO offerings (org_id, supplier_party_id, category, title, kind, unit, cash_price_rials, barter_price_rials, monthly_capacity, region, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            actor.orgId, input.supplierPartyId, input.category.trim(), input.title.trim(), input.kind, input.unit ?? null, cash, barter, input.monthlyCapacity ?? null, input.region ?? null, nowIso(deps),
          )).id;
      for (const l of lines) await deps.db.run('INSERT INTO offering_lines (offering_id, line_kind, title, price_rials) VALUES (?, ?, ?, ?)', id, l.lineKind, l.title.trim(), l.priceRials);
      await audit(deps, actor, 'offering.create', 'offering', id);
      return id;
    });
}

/** Lists active offerings with supplier name and lines. */
export async function listOfferings(deps: Deps, actor: Actor, filter: { category?: string; supplierPartyId?: number } = {}) {
  requirePerm(actor, 'cases.read');
  const rows = await deps.db.all<{ id: number; supplierPartyId: number; supplierName: string; category: string; title: string; kind: string; unit: string | null; cashPriceRials: number | null; barterPriceRials: number | null; monthlyCapacity: number | null; region: string | null }>(
      `SELECT o.id, o.supplier_party_id supplierPartyId, s.name supplierName, o.category, o.title, o.kind, o.unit, o.cash_price_rials cashPriceRials, o.barter_price_rials barterPriceRials, o.monthly_capacity monthlyCapacity, o.region
     FROM offerings o JOIN parties s ON s.id = o.supplier_party_id WHERE o.org_id = ? AND o.active = 1 AND (? IS NULL OR o.category = ?) AND (? IS NULL OR o.supplier_party_id = ?) ORDER BY o.category, o.title`,
      actor.orgId, filter.category ?? null, filter.category ?? null, filter.supplierPartyId ?? null, filter.supplierPartyId ?? null,
    );
  return (await mapAsync(rows, async (r) => ({ ...r, lines: await offeringLines(deps, r.id) })));
}

export async function offeringLines(deps: Deps, offeringId: number) {
  return await deps.db.all<{ id: number; lineKind: 'goods' | 'service'; title: string; priceRials: number }>(
      'SELECT id, line_kind lineKind, title, price_rials priceRials FROM offering_lines WHERE offering_id = ? ORDER BY id', offeringId,
    );
}
