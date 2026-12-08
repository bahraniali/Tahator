/**
 * Cash purchasing (not barter): a request for quotes to invited suppliers, quotes split into goods and services,
 * a comparison, and the award that turns the chosen quote into a purchase deal on the same board machinery.
 *
 * Rules: only invited suppliers quote, once each (a new quote replaces their own earlier one while the request is open);
 * goods and services are priced separately; the award creates an approved purchase deal (the buyer's own choice is the approval)
 * with a goods leg, a service leg and the buyer's cash leg, so delivery, retention and payment follow the barter rules.
 * Never: awards a closed request; shows a supplier another supplier's quote in the portal.
 */
import { audit, requirePerm, nowIso, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { joinCase, autoDone, assertPhaseAtLeast, caseEvent, getCaseRow, registerGate } from '../board/cases.ts';
import { currentScore } from '../qualification/qualification.ts';
import { dealOfCase } from '../deals/deals.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { mapAsync } from '../../lib/async.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';

export interface RfqItemInput { title: string; lineKind: 'goods' | 'service'; quantity: number; unit?: string }

/** Opens a request for quotes in a purchase case and invites suppliers. */
export async function createRfq(deps: Deps, actor: Actor, caseId: number, input: { title: string; needByDay?: string; items: RfqItemInput[]; supplierPartyIds: number[] }): Promise<number> {
  requirePerm(actor, 'procurement.write');
  ensure(input.title?.trim(), 'عنوان استعلام را بنویسید.', 'title');
  ensure(Array.isArray(input.items) && input.items.length > 0, 'دست‌کم یک قلم کالا یا خدمت بنویسید.', 'items');
  ensure(Array.isArray(input.supplierPartyIds) && input.supplierPartyIds.length > 0, 'دست‌کم یک تأمین‌کننده را دعوت کنید.', 'supplierPartyIds');
  return await deps.db.tx(async () => {
      const c = await getCaseRow(deps, caseId);
      ensure(c.kind === 'purchase', 'استعلام قیمت فقط در پرونده خرید نقدی است.', 'form');
      ensure(c.status === 'active', 'این پرونده بسته است.', 'form');
      await assertPhaseAtLeast(deps, c, 'assessment', 'استعلام قیمت');
      ensure(!(await deps.db.q.selectFrom('rfqs').select('id').where('case_id', '=', caseId).where('status', '=', 'open').executeTakeFirst()), 'این پرونده یک استعلام باز دارد.', 'form');
      const buyer = await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', caseId).where('side', '=', 'buyer').executeTakeFirst();
      if (!buyer) throw new DomainError('اول خریدار را به پرونده اضافه کنید.', 'form');
      const id = idOf(await deps.db.q.insertInto('rfqs').values({
        case_id: caseId, buyer_party_id: buyer.party_id, title: input.title.trim(), need_by_day: input.needByDay ?? null, created_at: nowIso(deps),
      }).executeTakeFirst());
      for (const it of input.items) {
        ensure(it.title?.trim(), 'عنوان هر قلم را بنویسید.', 'items');
        ensure(it.lineKind === 'goods' || it.lineKind === 'service', 'نوع هر قلم کالا یا خدمت است.', 'items');
        ensure(Number.isInteger(it.quantity) && it.quantity > 0, 'مقدار هر قلم عددی مثبت است.', 'items');
        await deps.db.q.insertInto('rfq_items').values({ rfq_id: id, title: it.title.trim(), line_kind: it.lineKind, quantity: it.quantity, unit: it.unit ?? null }).execute();
      }
      for (const sid of [...new Set(input.supplierPartyIds)]) {
        const ok = await deps.db.q.selectFrom('party_roles').select('party_id').where('party_id', '=', sid).where('role', 'in', ['supplier', 'service_provider']).executeTakeFirst();
        if (!ok) throw new DomainError('فقط تأمین‌کننده یا پیمانکار خدمات دعوت می‌شود.', 'supplierPartyIds');
        await deps.db.q.insertInto('rfq_invites').values({ rfq_id: id, supplier_party_id: sid }).execute();
      }
      await autoDone(deps, actor, caseId, 'rfq', 'invite');
      await caseEvent(deps, actor, caseId, 'rfq', `استعلام «${input.title.trim()}» برای ${input.supplierPartyIds.length.toLocaleString('fa-IR')} تأمین‌کننده فرستاده شد.`);
      return id;
    });
}

interface RfqRow { id: number; case_id: number; buyer_party_id: number; title: string; need_by_day: string | null; status: string; awarded_quote_id: number | null }

async function getRfqRow(deps: Deps, id: number): Promise<RfqRow> {
  const r = await deps.db.q.selectFrom('rfqs')
    .select(['id', 'case_id', 'buyer_party_id', 'title', 'need_by_day', 'status', 'awarded_quote_id']).where('id', '=', id).executeTakeFirst();
  if (!r) throw new NotFound('استعلام پیدا نشد.');
  return r;
}

/** Records a quote: by staff for an invited supplier, or by the supplier itself from the portal. */
export async function submitQuote(deps: Deps, actor: Actor, rfqId: number, input: { supplierPartyId?: number; goodsRials: number; servicesRials: number; deliveryDays: number; notes?: string }): Promise<number> {
  const supplier = actor.kind === 'party' ? actor.partyId! : input.supplierPartyId!;
  if (actor.kind === 'staff') requirePerm(actor, 'procurement.write');
  return await deps.db.tx(async () => {
      const r = await getRfqRow(deps, rfqId);
      if (!(await isInvited(deps, rfqId, supplier ?? -1))) {
        if (actor.kind === 'party') throw new NotFound('استعلام پیدا نشد.');
        throw new DomainError('این تأمین‌کننده به استعلام دعوت نشده است.', 'supplierPartyId');
      }
      ensure(r.status === 'open', 'این استعلام بسته شده است.', 'form');
      ensure(isValidRials(input.goodsRials) && input.goodsRials >= 0 && isValidRials(input.servicesRials) && input.servicesRials >= 0, 'مبلغ‌ها را درست وارد کنید.', 'goodsRials');
      ensure(input.goodsRials + input.servicesRials > 0, 'جمع پیشنهاد صفر است.', 'goodsRials');
      ensure(Number.isInteger(input.deliveryDays) && input.deliveryDays > 0 && input.deliveryDays < 1000, 'مدت تحویل را به روز بنویسید.', 'deliveryDays');
      await deps.db.q.deleteFrom('quotes').where('rfq_id', '=', rfqId).where('supplier_party_id', '=', supplier).execute();
      const id = idOf(await deps.db.q.insertInto('quotes').values({
        rfq_id: rfqId, supplier_party_id: supplier, goods_rials: input.goodsRials, services_rials: input.servicesRials,
        delivery_days: input.deliveryDays, notes: input.notes?.trim() || null, created_at: nowIso(deps),
      }).executeTakeFirst());
      const invited = await countWhere(deps, 'rfq_invites', rfqId);
      const quoted = await countWhere(deps, 'quotes', rfqId);
      if (quoted >= invited) await autoDone(deps, actor, r.case_id, 'rfq', 'quotes');
      await caseEvent(deps, actor, r.case_id, 'quote', 'پیشنهاد قیمت تازه رسید.');
      return id;
    });
}

/** The request with its items, invitees and a comparison of quotes (cheapest and fastest marked). */
export async function getRfq(deps: Deps, actor: Actor, rfqId: number) {
  const r = await getRfqRow(deps, rfqId);
  if (actor.kind === 'party') {
    if (!(await isInvited(deps, rfqId, actor.partyId ?? -1))) throw new NotFound('استعلام پیدا نشد.');
  } else requirePerm(actor, 'cases.read');
  const items = await deps.db.q.selectFrom('rfq_items').select(['id', 'title', 'line_kind as lineKind', 'quantity', 'unit']).where('rfq_id', '=', rfqId).orderBy('id').execute();
  let qq = deps.db.q.selectFrom('quotes as q').innerJoin('parties as p', 'p.id', 'q.supplier_party_id')
    .select(['q.id', 'q.supplier_party_id as supplierPartyId', 'p.name as supplierName', 'q.goods_rials as goodsRials', 'q.services_rials as servicesRials',
      'q.delivery_days as deliveryDays', 'q.notes', 'q.created_at as createdAt'])
    .where('q.rfq_id', '=', rfqId);
  // A supplier in the portal sees only its own quote, filtered in SQL.
  if (actor.kind === 'party') qq = qq.where('q.supplier_party_id', '=', actor.partyId!);
  const quotes = await qq.orderBy(sql`q.goods_rials + q.services_rials`).orderBy('q.delivery_days').execute();
  const minTotal = Math.min(...quotes.map((q) => q.goodsRials + q.servicesRials));
  const minDays = Math.min(...quotes.map((q) => q.deliveryDays));
  return {
    id: r.id, caseId: r.case_id, title: r.title, needByDay: r.need_by_day, status: r.status, awardedQuoteId: r.awarded_quote_id, items,
    invites: actor.kind === 'party' ? [] : (await deps.db.q.selectFrom('rfq_invites as i').innerJoin('parties as p', 'p.id', 'i.supplier_party_id')
      .select(['p.id as partyId', 'p.name', sql<number>`EXISTS (SELECT 1 FROM quotes q WHERE q.rfq_id = i.rfq_id AND q.supplier_party_id = p.id)`.as('quoted')])
      .where('i.rfq_id', '=', rfqId).execute())
      .map((i) => ({ ...i, quoted: !!Number(i.quoted) })),
    quotes: (await mapAsync(quotes, async (q) => {
          const s = await currentScore(deps, q.supplierPartyId);
          return { ...q, totalRials: q.goodsRials + q.servicesRials, cheapest: q.goodsRials + q.servicesRials === minTotal, fastest: q.deliveryDays === minDays, tier: s?.tier ?? null };
        })),
  };
}

/** The request of a case (open or awarded), if any. */
export async function rfqOfCase(deps: Deps, caseId: number): Promise<{ id: number } | undefined> {
  return await deps.db.q.selectFrom('rfqs').select('id').where('case_id', '=', caseId).where('status', '<>', 'cancelled').orderBy('id', 'desc').limit(1).executeTakeFirst();
}

async function isInvited(deps: Deps, rfqId: number, partyId: number): Promise<boolean> {
  return !!(await deps.db.q.selectFrom('rfq_invites').select('rfq_id').where('rfq_id', '=', rfqId).where('supplier_party_id', '=', partyId).executeTakeFirst());
}

async function countWhere(deps: Deps, table: 'rfq_invites' | 'quotes', rfqId: number): Promise<number> {
  const r = await deps.db.q.selectFrom(table).select((e) => e.fn.countAll<number>().as('n')).where('rfq_id', '=', rfqId).executeTakeFirstOrThrow();
  return Number(r.n);
}

/** Chooses a quote: closes the request and builds the approved purchase deal from it. Returns the deal id. */
export async function awardQuote(deps: Deps, actor: Actor, rfqId: number, quoteId: number): Promise<number> {
  requirePerm(actor, 'procurement.write');
  return await deps.db.tx(async () => {
      const r = await getRfqRow(deps, rfqId);
      ensure(r.status === 'open', 'این استعلام قبلاً بسته شده است.', 'form');
      const c = await getCaseRow(deps, r.case_id);
      ensure(c.status === 'active' && c.stage_key === 'award', 'انتخاب پیشنهاد در مرحله «انتخاب تأمین‌کننده» انجام می‌شود.', 'form');
      const q = await deps.db.q.selectFrom('quotes').select(['id', 'supplier_party_id', 'goods_rials', 'services_rials', 'delivery_days'])
        .where('id', '=', quoteId).where('rfq_id', '=', rfqId).executeTakeFirst();
      if (!q) throw new NotFound('پیشنهاد پیدا نشد.');
      ensure(!(await dealOfCase(deps, c.id)), 'این پرونده معامله دارد.', 'form');
      await deps.db.q.updateTable('rfqs').set({ status: 'awarded', awarded_quote_id: q.id }).where('id', '=', rfqId).execute();
      const joined = await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', c.id).where('party_id', '=', q.supplier_party_id).executeTakeFirst();
      if (!joined) await joinCase(deps, actor, c.id, q.supplier_party_id, 'supplier');
      const now = nowIso(deps);
      const dealId = idOf(await deps.db.q.insertInto('deals').values({ case_id: c.id, kind: 'purchase', status: 'approved', created_at: now }).executeTakeFirst());
      const due = new Date(deps.clock().getTime() + q.delivery_days * 86_400_000).toISOString().slice(0, 10);
      const leg = async (from: number, to: number, kind: string, title: string, value: number) => {
        if (value > 0) await deps.db.q.insertInto('deal_legs').values({ deal_id: dealId, from_party_id: from, to_party_id: to, kind, title, value_rials: value, due_day: due, created_at: now }).execute();
      };
      await leg(q.supplier_party_id, r.buyer_party_id, 'goods', `کالای ${r.title}`, q.goods_rials);
      await leg(q.supplier_party_id, r.buyer_party_id, 'service', `خدمات ${r.title}`, q.services_rials);
      await leg(r.buyer_party_id, q.supplier_party_id, 'cash', `پرداخت ${r.title}`, q.goods_rials + q.services_rials);
      await autoDone(deps, actor, c.id, 'award', 'award');
      await autoDone(deps, actor, c.id, 'rfq', 'compare');
      await audit(deps, actor, 'rfq.award', 'rfq', rfqId, { quoteId });
      await caseEvent(deps, actor, c.id, 'award', 'پیشنهاد انتخاب شد و معامله خرید ساخته شد.');
      return dealId;
    });
}

registerGate('rfq', async (deps, c) => {
  if (c.kind !== 'purchase') return null;
  const r = await rfqOfCase(deps, c.id);
  if (!r) return 'هنوز استعلامی فرستاده نشده است.';
  const n = await countWhere(deps, 'quotes', r.id);
  return n === 0 ? 'هنوز هیچ پیشنهادی نرسیده است.' : null;
});

registerGate('award', async (deps, c) => {
  if (c.kind !== 'purchase') return null;
  return (await dealOfCase(deps, c.id)) ? null : 'هنوز پیشنهادی انتخاب نشده است.';
});

