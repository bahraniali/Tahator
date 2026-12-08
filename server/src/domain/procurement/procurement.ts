/**
 * Requests for quotes, one per need card (decision 0032), in a cash purchase or a barter request: invited suppliers answer with
 * a price split into goods and services, a technical offer and whether they take property; finance marks each price fair, high or low;
 * the award picks a winner for the card.
 *
 * Rules: only invited suppliers quote, once each (a new quote replaces their own earlier one while the request is open);
 * one open request per need card; a barter request's buyer is the builder; in a purchase case the award creates an approved purchase deal
 * (the buyer's own choice is the approval) with a goods leg, a service leg and the buyer's cash leg; in a barter request the award
 * joins the supplier to the case and marks the card's winner, and the deal is built from it later.
 * Never: awards a closed request; shows a supplier another supplier's quote in the portal; shows the builder who quoted (see portal.ts).
 */
import { audit, requirePerm, nowIso, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { joinCase, autoDone, assertPhaseAtLeast, casePhase, caseEvent, getCaseRow, registerGate } from '../board/cases.ts';
import { currentScore } from '../qualification/qualification.ts';
import { dealOfCase } from '../deals/deals.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { mapAsync } from '../../lib/async.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';

export interface RfqItemInput { title: string; lineKind: 'goods' | 'service'; quantity: number; unit?: string }

/** Opens a request for quotes for one need card (or, in a purchase case without cards, for the case) and invites suppliers. */
export async function createRfq(deps: Deps, actor: Actor, caseId: number, input: { title: string; needId?: number; needByDay?: string; items: RfqItemInput[]; supplierPartyIds: number[] }): Promise<number> {
  requirePerm(actor, 'procurement.write');
  ensure(input.title?.trim(), 'عنوان استعلام را بنویسید.', 'title');
  ensure(Array.isArray(input.items) && input.items.length > 0, 'دست‌کم یک قلم کالا یا خدمت بنویسید.', 'items');
  ensure(Array.isArray(input.supplierPartyIds) && input.supplierPartyIds.length > 0, 'دست‌کم یک تأمین‌کننده را دعوت کنید.', 'supplierPartyIds');
  return await deps.db.tx(async () => {
      const c = await getCaseRow(deps, caseId);
      ensure(c.kind === 'purchase' || c.kind === 'barter', 'استعلام قیمت در پرونده خرید یا تهاتر است.', 'form');
      ensure(c.status === 'active', 'این پرونده بسته است.', 'form');
      await assertPhaseAtLeast(deps, c, 'assessment', 'استعلام قیمت');
      ensure((await casePhase(deps, c)) !== 'monitoring', 'پرونده در پایش است؛ استعلام تازه در یک درخواست تازه.', 'form');
      const need = input.needId ? await deps.db.q.selectFrom('case_needs').select(['id', 'mode', 'status']).where('id', '=', input.needId).where('case_id', '=', caseId).executeTakeFirst() : undefined;
      if (input.needId) ensure(need, 'کارت نیاز در این پرونده پیدا نشد.', 'needId');
      if (need) ensure(need.status === 'open', 'این کارت نیاز باز نیست.', 'needId');
      if (c.kind === 'barter') ensure(need, 'استعلام تهاتری برای یک کارت نیاز است؛ کارت را انتخاب کنید.', 'needId');
      let open = deps.db.q.selectFrom('rfqs').select('id').where('case_id', '=', caseId).where('status', '=', 'open');
      open = need ? open.where('need_id', '=', need.id) : open.where('need_id', 'is', null);
      ensure(!(await open.executeTakeFirst()), need ? 'این کارت نیاز یک استعلام باز دارد.' : 'این پرونده یک استعلام باز دارد.', 'form');
      const buyer = await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', caseId).where('side', '=', c.kind === 'barter' ? 'builder' : 'buyer').executeTakeFirst();
      if (!buyer) throw new DomainError(c.kind === 'barter' ? 'سازندهٔ پرونده مشخص نیست.' : 'اول خریدار را به پرونده اضافه کنید.', 'form');
      const mode = c.kind === 'purchase' ? 'cash' : need!.mode;
      const id = idOf(await deps.db.q.insertInto('rfqs').values({
        case_id: caseId, need_id: need?.id ?? null, mode, buyer_party_id: buyer.party_id, title: input.title.trim(), need_by_day: input.needByDay ?? null, created_at: nowIso(deps),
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

interface RfqRow { id: number; case_id: number; need_id: number | null; mode: string; buyer_party_id: number; title: string; need_by_day: string | null; status: string; awarded_quote_id: number | null }

async function getRfqRow(deps: Deps, id: number): Promise<RfqRow> {
  const r = await deps.db.q.selectFrom('rfqs')
    .select(['id', 'case_id', 'need_id', 'mode', 'buyer_party_id', 'title', 'need_by_day', 'status', 'awarded_quote_id']).where('id', '=', id).executeTakeFirst();
  if (!r) throw new NotFound('استعلام پیدا نشد.');
  return r;
}

/** Records a quote: by staff for an invited supplier, or by the supplier itself from the portal. */
export async function submitQuote(deps: Deps, actor: Actor, rfqId: number, input: { supplierPartyId?: number; goodsRials: number; servicesRials: number; deliveryDays: number; notes?: string; techNote?: string; acceptsBarter?: boolean }): Promise<number> {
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
      // barter only: the supplier takes property; cash only: never; both: the supplier says
      const barter = r.mode === 'barter' ? 1 : r.mode === 'cash' ? 0 : input.acceptsBarter ? 1 : 0;
      await deps.db.q.deleteFrom('quotes').where('rfq_id', '=', rfqId).where('supplier_party_id', '=', supplier).execute();
      const id = idOf(await deps.db.q.insertInto('quotes').values({
        rfq_id: rfqId, supplier_party_id: supplier, goods_rials: input.goodsRials, services_rials: input.servicesRials,
        delivery_days: input.deliveryDays, notes: input.notes?.trim() || null, tech_note: input.techNote?.trim().slice(0, 4000) || null, accepts_barter: barter, created_at: nowIso(deps),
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
      'q.delivery_days as deliveryDays', 'q.notes', 'q.tech_note as techNote', 'q.accepts_barter as acceptsBarter', 'q.price_review as priceReview', 'q.price_review_note as priceReviewNote', 'q.created_at as createdAt'])
    .where('q.rfq_id', '=', rfqId);
  // A supplier in the portal sees only its own quote, filtered in SQL.
  if (actor.kind === 'party') qq = qq.where('q.supplier_party_id', '=', actor.partyId!);
  const quotes = await qq.orderBy(sql`q.goods_rials + q.services_rials`).orderBy('q.delivery_days').execute();
  const minTotal = Math.min(...quotes.map((q) => q.goodsRials + q.servicesRials));
  const minDays = Math.min(...quotes.map((q) => q.deliveryDays));
  return {
    id: r.id, caseId: r.case_id, needId: r.need_id, mode: r.mode, title: r.title, needByDay: r.need_by_day, status: r.status, awardedQuoteId: r.awarded_quote_id, items,
    invites: actor.kind === 'party' ? [] : (await deps.db.q.selectFrom('rfq_invites as i').innerJoin('parties as p', 'p.id', 'i.supplier_party_id')
      .select(['p.id as partyId', 'p.name', sql<number>`EXISTS (SELECT 1 FROM quotes q WHERE q.rfq_id = i.rfq_id AND q.supplier_party_id = p.id)`.as('quoted')])
      .where('i.rfq_id', '=', rfqId).execute())
      .map((i) => ({ ...i, quoted: !!Number(i.quoted) })),
    quotes: (await mapAsync(quotes, async (q) => {
          const s = await currentScore(deps, q.supplierPartyId);
          // a supplier never sees finance's review of its own price
          const review = actor.kind === 'party' ? { priceReview: null, priceReviewNote: null } : {};
          return { ...q, ...review, acceptsBarter: !!q.acceptsBarter, totalRials: q.goodsRials + q.servicesRials, cheapest: q.goodsRials + q.servicesRials === minTotal, fastest: q.deliveryDays === minDays, tier: s?.tier ?? null };
        })),
  };
}

/** Finance's word on a quote's price: fair, high or low against the price list and the market, with a short note. */
export async function reviewQuotePrice(deps: Deps, actor: Actor, quoteId: number, input: { verdict: 'fair' | 'high' | 'low'; note?: string }): Promise<void> {
  requirePerm(actor, 'prices.write');
  ensure(['fair', 'high', 'low'].includes(input.verdict), 'نظر را انتخاب کنید: مناسب، گران یا ارزان.', 'verdict');
  ensure(input.verdict === 'fair' || (input.note?.trim().length ?? 0) >= 2, 'برای گران یا ارزان یک خط دلیل بنویسید.', 'note');
  const q = await deps.db.q.selectFrom('quotes as q').innerJoin('rfqs as r', 'r.id', 'q.rfq_id').select(['q.id', 'r.status', 'r.case_id', 'r.id as rfqId']).where('q.id', '=', quoteId).executeTakeFirst();
  if (!q) throw new NotFound('پیشنهاد پیدا نشد.');
  ensure(q.status === 'open', 'این استعلام بسته شده است.', 'form');
  await deps.db.q.updateTable('quotes').set({ price_review: input.verdict, price_review_note: input.note?.trim().slice(0, 300) || null, price_reviewed_by: actor.userId }).where('id', '=', quoteId).execute();
  await audit(deps, actor, 'quote.price_review', 'rfq', q.rfqId, { quoteId, verdict: input.verdict });
}

/** Every request for quotes of a case, newest first, with its card and how many answered. */
export async function rfqsOfCase(deps: Deps, caseId: number) {
  return (await deps.db.q.selectFrom('rfqs as r').leftJoin('case_needs as n', 'n.id', 'r.need_id')
    .select(['r.id', 'r.title', 'r.status', 'r.mode', 'r.need_id as needId', 'n.title as needTitle', 'r.awarded_quote_id as awardedQuoteId',
      sql<number>`(SELECT COUNT(*) FROM rfq_invites i WHERE i.rfq_id = r.id)`.as('invited'), sql<number>`(SELECT COUNT(*) FROM quotes q WHERE q.rfq_id = r.id)`.as('quoted')])
    .where('r.case_id', '=', caseId).where('r.status', '<>', 'cancelled').orderBy('r.id', 'desc').execute()).map((r) => ({ ...r, invited: Number(r.invited), quoted: Number(r.quoted) }));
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

/**
 * Chooses a quote: closes the request and marks the card's winner. In a purchase case it builds the approved purchase deal (returns its id);
 * in a barter request the supplier joins the case and the deal is built from the winners later (returns null).
 */
export async function awardQuote(deps: Deps, actor: Actor, rfqId: number, quoteId: number): Promise<number | null> {
  requirePerm(actor, 'procurement.write');
  return await deps.db.tx(async () => {
      const r = await getRfqRow(deps, rfqId);
      ensure(r.status === 'open', 'این استعلام قبلاً بسته شده است.', 'form');
      const c = await getCaseRow(deps, r.case_id);
      ensure(c.status === 'active', 'این پرونده بسته است.', 'form');
      if (c.kind === 'purchase') ensure(c.stage_key === 'award', 'انتخاب پیشنهاد در مرحله «انتخاب تأمین‌کننده» انجام می‌شود.', 'form');
      else ensure(['assessment', 'agreement'].includes(await casePhase(deps, c)), 'انتخاب پیشنهاد در مرحلهٔ ارزیابی یا توافق است.', 'form');
      const q = await deps.db.q.selectFrom('quotes').select(['id', 'supplier_party_id', 'goods_rials', 'services_rials', 'delivery_days'])
        .where('id', '=', quoteId).where('rfq_id', '=', rfqId).executeTakeFirst();
      if (!q) throw new NotFound('پیشنهاد پیدا نشد.');
      if (c.kind === 'purchase') ensure(!(await dealOfCase(deps, c.id)), 'این پرونده معامله دارد.', 'form');
      await deps.db.q.updateTable('rfqs').set({ status: 'awarded', awarded_quote_id: q.id }).where('id', '=', rfqId).execute();
      if (r.need_id) await deps.db.q.updateTable('case_needs').set({ awarded_quote_id: q.id }).where('id', '=', r.need_id).execute();
      const joined = await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', c.id).where('party_id', '=', q.supplier_party_id).executeTakeFirst();
      if (!joined) await joinCase(deps, actor, c.id, q.supplier_party_id, 'supplier');
      await audit(deps, actor, 'rfq.award', 'rfq', rfqId, { quoteId });
      if (c.kind !== 'purchase') {
        await caseEvent(deps, actor, c.id, 'award', `برای «${r.title}» پیشنهاد برنده انتخاب شد.`);
        return null;
      }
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

