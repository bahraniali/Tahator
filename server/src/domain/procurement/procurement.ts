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
import { joinCase, autoDone, caseEvent, getCaseRow, registerGate } from '../board/cases.ts';
import { currentScore } from '../qualification/qualification.ts';
import { dealOfCase } from '../deals/deals.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { mapAsync } from "../../lib/async.ts";

export interface RfqItemInput { title: string; lineKind: 'goods' | 'service'; quantity: number; unit?: string }

/** Opens a request for quotes in a purchase case and invites suppliers. */
export async function createRfq(deps: Deps, actor: Actor, caseId: number, input: { title: string; needByDay?: string; items: RfqItemInput[]; supplierPartyIds: number[] }): Promise<number> {
  requirePerm(actor, 'procurement.write');
  ensure(input.title?.trim(), 'عنوان استعلام را بنویسید.', 'title');
  ensure(Array.isArray(input.items) && input.items.length > 0, 'دست‌کم یک قلم کالا یا خدمت بنویسید.', 'items');
  ensure(Array.isArray(input.supplierPartyIds) && input.supplierPartyIds.length > 0, 'دست‌کم یک تأمین‌کننده را دعوت کنید.', 'supplierPartyIds');
  return await deps.db.tx(async () => {
      const c = await getCaseRow(deps, actor.orgId, caseId);
      ensure(c.kind === 'purchase', 'استعلام قیمت فقط در پرونده خرید نقدی است.', 'form');
      ensure(c.status === 'active', 'این پرونده بسته است.', 'form');
      ensure(!(await deps.db.get("SELECT 1 FROM rfqs WHERE case_id = ? AND status = 'open'", caseId)), 'این پرونده یک استعلام باز دارد.', 'form');
      const buyer = await deps.db.get<{ party_id: number }>("SELECT party_id FROM case_parties WHERE case_id = ? AND side = 'buyer'", caseId);
      if (!buyer) throw new DomainError('اول خریدار را به پرونده اضافه کنید.', 'form');
      const id = (await deps.db.run('INSERT INTO rfqs (org_id, case_id, buyer_party_id, title, need_by_day, created_at) VALUES (?, ?, ?, ?, ?, ?)', actor.orgId, caseId, buyer.party_id, input.title.trim(), input.needByDay ?? null, nowIso(deps))).id;
      for (const it of input.items) {
        ensure(it.title?.trim(), 'عنوان هر قلم را بنویسید.', 'items');
        ensure(it.lineKind === 'goods' || it.lineKind === 'service', 'نوع هر قلم کالا یا خدمت است.', 'items');
        ensure(Number.isInteger(it.quantity) && it.quantity > 0, 'مقدار هر قلم عددی مثبت است.', 'items');
        await deps.db.run('INSERT INTO rfq_items (rfq_id, title, line_kind, quantity, unit) VALUES (?, ?, ?, ?, ?)', id, it.title.trim(), it.lineKind, it.quantity, it.unit ?? null);
      }
      for (const sid of [...new Set(input.supplierPartyIds)]) {
        const ok = await deps.db.get("SELECT 1 FROM parties p JOIN party_roles r ON r.party_id = p.id WHERE p.id = ? AND p.org_id = ? AND r.role IN ('supplier', 'service_provider')", sid, actor.orgId);
        if (!ok) throw new DomainError('فقط تأمین‌کننده یا پیمانکار خدمات دعوت می‌شود.', 'supplierPartyIds');
        await deps.db.run('INSERT INTO rfq_invites (rfq_id, supplier_party_id) VALUES (?, ?)', id, sid);
      }
      await autoDone(deps, actor, caseId, 'rfq', 'invite');
      await caseEvent(deps, actor, caseId, 'rfq', `استعلام «${input.title.trim()}» برای ${input.supplierPartyIds.length.toLocaleString('fa-IR')} تأمین‌کننده فرستاده شد.`);
      return id;
    });
}

interface RfqRow { id: number; org_id: number; case_id: number; buyer_party_id: number; title: string; need_by_day: string | null; status: string; awarded_quote_id: number | null }

async function getRfqRow(deps: Deps, orgId: number, id: number): Promise<RfqRow> {
  const r = await deps.db.get<RfqRow>('SELECT * FROM rfqs WHERE id = ? AND org_id = ?', id, orgId);
  if (!r) throw new NotFound('استعلام پیدا نشد.');
  return r;
}

/** Records a quote: by staff for an invited supplier, or by the supplier itself from the portal. */
export async function submitQuote(deps: Deps, actor: Actor, rfqId: number, input: { supplierPartyId?: number; goodsRials: number; servicesRials: number; deliveryDays: number; notes?: string }): Promise<number> {
  const supplier = actor.kind === 'party' ? actor.partyId! : input.supplierPartyId!;
  if (actor.kind === 'staff') requirePerm(actor, 'procurement.write');
  return await deps.db.tx(async () => {
      const r = await getRfqRow(deps, actor.orgId, rfqId);
      if (!(await deps.db.get('SELECT 1 FROM rfq_invites WHERE rfq_id = ? AND supplier_party_id = ?', rfqId, supplier ?? -1))) {
        if (actor.kind === 'party') throw new NotFound('استعلام پیدا نشد.');
        throw new DomainError('این تأمین‌کننده به استعلام دعوت نشده است.', 'supplierPartyId');
      }
      ensure(r.status === 'open', 'این استعلام بسته شده است.', 'form');
      ensure(isValidRials(input.goodsRials) && input.goodsRials >= 0 && isValidRials(input.servicesRials) && input.servicesRials >= 0, 'مبلغ‌ها را درست وارد کنید.', 'goodsRials');
      ensure(input.goodsRials + input.servicesRials > 0, 'جمع پیشنهاد صفر است.', 'goodsRials');
      ensure(Number.isInteger(input.deliveryDays) && input.deliveryDays > 0 && input.deliveryDays < 1000, 'مدت تحویل را به روز بنویسید.', 'deliveryDays');
      await deps.db.run('DELETE FROM quotes WHERE rfq_id = ? AND supplier_party_id = ?', rfqId, supplier);
      const id = (await deps.db.run('INSERT INTO quotes (org_id, rfq_id, supplier_party_id, goods_rials, services_rials, delivery_days, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            actor.orgId, rfqId, supplier, input.goodsRials, input.servicesRials, input.deliveryDays, input.notes?.trim() || null, nowIso(deps))).id;
      const invited = (await deps.db.get<{ n: number }>('SELECT COUNT(*) n FROM rfq_invites WHERE rfq_id = ?', rfqId))!.n;
      const quoted = (await deps.db.get<{ n: number }>('SELECT COUNT(*) n FROM quotes WHERE rfq_id = ?', rfqId))!.n;
      if (quoted >= invited) await autoDone(deps, actor, r.case_id, 'rfq', 'quotes');
      await caseEvent(deps, actor, r.case_id, 'quote', 'پیشنهاد قیمت تازه رسید.');
      return id;
    });
}

/** The request with its items, invitees and a comparison of quotes (cheapest and fastest marked). */
export async function getRfq(deps: Deps, actor: Actor, rfqId: number) {
  const r = await getRfqRow(deps, actor.orgId, rfqId);
  if (actor.kind === 'party') {
    if (!(await deps.db.get('SELECT 1 FROM rfq_invites WHERE rfq_id = ? AND supplier_party_id = ?', rfqId, actor.partyId ?? -1))) throw new NotFound('استعلام پیدا نشد.');
  } else requirePerm(actor, 'cases.read');
  const items = await deps.db.all('SELECT id, title, line_kind lineKind, quantity, unit FROM rfq_items WHERE rfq_id = ? ORDER BY id', rfqId);
  const quotes = await deps.db.all<{ id: number; supplierPartyId: number; supplierName: string; goodsRials: number; servicesRials: number; deliveryDays: number; notes: string | null; createdAt: string }>(
      `SELECT q.id, q.supplier_party_id supplierPartyId, p.name supplierName, q.goods_rials goodsRials, q.services_rials servicesRials, q.delivery_days deliveryDays, q.notes, q.created_at createdAt
     FROM quotes q JOIN parties p ON p.id = q.supplier_party_id WHERE q.rfq_id = ? ${actor.kind === 'party' ? 'AND q.supplier_party_id = ?' : ''} ORDER BY q.goods_rials + q.services_rials, q.delivery_days`,
      ...(actor.kind === 'party' ? [rfqId, actor.partyId!] : [rfqId]),
    );
  const minTotal = Math.min(...quotes.map((q) => q.goodsRials + q.servicesRials));
  const minDays = Math.min(...quotes.map((q) => q.deliveryDays));
  return {
    id: r.id, caseId: r.case_id, title: r.title, needByDay: r.need_by_day, status: r.status, awardedQuoteId: r.awarded_quote_id, items,
    invites: actor.kind === 'party' ? [] : (await deps.db.all<{ partyId: number; name: string; quoted: number }>('SELECT p.id partyId, p.name, EXISTS (SELECT 1 FROM quotes q WHERE q.rfq_id = i.rfq_id AND q.supplier_party_id = p.id) quoted FROM rfq_invites i JOIN parties p ON p.id = i.supplier_party_id WHERE i.rfq_id = ?', rfqId))
      .map((i) => ({ ...i, quoted: !!i.quoted })),
    quotes: (await mapAsync(quotes, async (q) => {
          const s = await currentScore(deps, actor.orgId, q.supplierPartyId);
          return { ...q, totalRials: q.goodsRials + q.servicesRials, cheapest: q.goodsRials + q.servicesRials === minTotal, fastest: q.deliveryDays === minDays, tier: s?.tier ?? null };
        })),
  };
}

/** The request of a case (open or awarded), if any. */
export async function rfqOfCase(deps: Deps, orgId: number, caseId: number): Promise<{ id: number } | undefined> {
  return await deps.db.get<{ id: number }>("SELECT id FROM rfqs WHERE org_id = ? AND case_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT 1", orgId, caseId);
}

/** Chooses a quote: closes the request and builds the approved purchase deal from it. Returns the deal id. */
export async function awardQuote(deps: Deps, actor: Actor, rfqId: number, quoteId: number): Promise<number> {
  requirePerm(actor, 'procurement.write');
  return await deps.db.tx(async () => {
      const r = await getRfqRow(deps, actor.orgId, rfqId);
      ensure(r.status === 'open', 'این استعلام قبلاً بسته شده است.', 'form');
      const c = await getCaseRow(deps, actor.orgId, r.case_id);
      ensure(c.status === 'active' && c.stage_key === 'award', 'انتخاب پیشنهاد در مرحله «انتخاب تأمین‌کننده» انجام می‌شود.', 'form');
      const q = await deps.db.get<{ id: number; supplier_party_id: number; goods_rials: number; services_rials: number; delivery_days: number }>('SELECT * FROM quotes WHERE id = ? AND rfq_id = ?', quoteId, rfqId);
      if (!q) throw new NotFound('پیشنهاد پیدا نشد.');
      ensure(!(await dealOfCase(deps, actor.orgId, c.id)), 'این پرونده معامله دارد.', 'form');
      await deps.db.run("UPDATE rfqs SET status = 'awarded', awarded_quote_id = ? WHERE id = ?", q.id, rfqId);
      if (!(await deps.db.get('SELECT 1 FROM case_parties WHERE case_id = ? AND party_id = ?', c.id, q.supplier_party_id))) await joinCase(deps, actor, c.id, q.supplier_party_id, 'supplier');
      const now = nowIso(deps);
      const dealId = (await deps.db.run("INSERT INTO deals (org_id, case_id, kind, status, created_at) VALUES (?, ?, 'purchase', 'approved', ?)", actor.orgId, c.id, now)).id;
      const due = new Date(deps.clock().getTime() + q.delivery_days * 86_400_000).toISOString().slice(0, 10);
      const leg = async (from: number, to: number, kind: string, title: string, value: number) => {
        if (value > 0) await deps.db.run('INSERT INTO deal_legs (org_id, deal_id, from_party_id, to_party_id, kind, title, value_rials, due_day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', actor.orgId, dealId, from, to, kind, title, value, due, now);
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
  const r = await rfqOfCase(deps, c.org_id, c.id);
  if (!r) return 'هنوز استعلامی فرستاده نشده است.';
  const n = (await deps.db.get<{ n: number }>('SELECT COUNT(*) n FROM quotes WHERE rfq_id = ?', r.id))!.n;
  return n === 0 ? 'هنوز هیچ پیشنهادی نرسیده است.' : null;
});

registerGate('award', async (deps, c) => {
  if (c.kind !== 'purchase') return null;
  return (await dealOfCase(deps, c.org_id, c.id)) ? null : 'هنوز پیشنهادی انتخاب نشده است.';
});

