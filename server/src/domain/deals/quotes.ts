/**
 * The quote («پیش‌فاکتور»): staff fill a cart from a menu of catalog items at finance's price of the day, add what the party gives
 * (a share of a unit or cash), and send it; the party only accepts or rejects; an accepted quote becomes the deal's legs with one tap.
 *
 * Rules: a line's price is finance's list price on the day it is added (an item without one cannot be added); a discount within the item's
 * cap needs nothing, above it the quote waits for someone with prices.write other than its author; the sent text is frozen with its SHA-256;
 * a party sees only quotes sent to it, filtered in SQL; conversion adds legs to the case's draft deal (making one if needed).
 * Never: lets a party change a quote; changes a sent quote (a new quote replaces it); reads a price from the supplier's own catalog row.
 */
import { audit, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { ensure, Forbidden, NotFound } from '../../lib/errors.ts';
import { idOf } from '../../db/db.ts';
import { sha256 } from '../../lib/crypto.ts';
import { assertCaseVisible, assertPhaseAtLeast, caseEvent, getCaseRow, joinCase } from '../board/cases.ts';
import { optionsOf, pickOptions } from '../catalog/options.ts';
import { pricesOn } from '../catalog/prices.ts';
import { freeShareBp } from '../projects/projects.ts';
import { addLeg, createDeal, dealOfCase } from './deals.ts';
import { ensureContractTemplates } from '../contracts/contracts.ts';
import { formatToman, isValidRials } from '../../../../shared/money.ts';
import { addDays, showDay } from '../../../../shared/time.ts';
import { sql } from 'kysely';

export type QuoteStatus = 'draft' | 'needs_approval' | 'sent' | 'accepted' | 'rejected' | 'withdrawn' | 'converted';
export interface LineInput { kind: 'offering' | 'asset' | 'cash'; side?: 'give' | 'take'; offeringId?: number; assetId?: number; shareBp?: number; qty?: number; discountBp?: number; amountRials?: number; title?: string; optionIds?: number[] }

async function quoteRow(deps: Deps, id: number) {
  const q = await deps.db.q.selectFrom('proformas').selectAll().where('id', '=', id).executeTakeFirst();
  if (!q) throw new NotFound('پیش‌فاکتور پیدا نشد.');
  return q;
}

/** Opens an empty quote for one party of a case. */
export async function createQuote(deps: Deps, actor: Actor, caseId: number, input: { partyId: number; priceMode?: 'cash' | 'barter'; validDays?: number }): Promise<number> {
  requirePerm(actor, 'deals.write');
  const c = await getCaseRow(deps, caseId);
  ensure(c.status === 'active', 'این پرونده بسته است.', 'form');
  await assertPhaseAtLeast(deps, c, 'agreement', 'پیش‌فاکتور');
  const onCase = await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', caseId).where('party_id', '=', input.partyId).executeTakeFirst();
  ensure(onCase, 'طرف پیش‌فاکتور باید در پرونده باشد.', 'partyId');
  const days = input.validDays ?? 7;
  ensure(Number.isInteger(days) && days >= 1 && days <= 90, 'اعتبار بین ۱ تا ۹۰ روز است.', 'validDays');
  const id = idOf(await deps.db.q.insertInto('proformas').values({
    case_id: caseId, party_id: input.partyId, pricing: input.priceMode === 'cash' ? 'cash' : (c.kind === 'purchase' ? 'cash' : 'barter'),
    valid_until: addDays(today(deps), days), created_by: actor.userId, created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
  await caseEvent(deps, actor, caseId, 'quote', 'پیش‌فاکتور تازه باز شد.');
  await audit(deps, actor, 'quote.create', 'quote', id);
  return id;
}

/** The menu for a quote: catalog items with today's price by category, and what the party can give (its assets' free shares). */
export async function quoteMenu(deps: Deps, actor: Actor, quoteId: number) {
  requirePerm(actor, 'cases.read');
  const q = await quoteRow(deps, quoteId);
  const items = await deps.db.q.selectFrom('offerings as o').innerJoin('parties as s', 's.id', 'o.supplier_party_id')
    .leftJoin('categories as k', 'k.id', 'o.category_id')
    .select(['o.id', 'o.title', 'o.kind', 'o.unit', 'o.category', 'k.parent_id as topId', 's.name as supplierName', 'o.supplier_party_id as supplierPartyId'])
    .where('o.active', '=', 1).where('o.supplier_party_id', '<>', q.party_id).orderBy('o.category').orderBy('o.title').execute();
  const prices = await pricesOn(deps, items.map((i) => i.id));
  const options = await optionsOf(deps, items.map((i) => i.id));
  const tops = new Map((await deps.db.q.selectFrom('categories').select(['id', 'name']).where('parent_id', 'is', null).execute()).map((t) => [t.id, t.name]));
  const assets = await deps.db.q.selectFrom('assets').select(['id', 'title', 'kind', 'base_value_rials as baseValueRials']).where('owner_party_id', '=', q.party_id).orderBy('id').execute();
  const photos = new Map(items.length ? (await deps.db.q.selectFrom('documents').select(['owner_id', sql<number>`MIN(id)`.as('id')])
    .where('owner_type', '=', 'offering').where('owner_id', 'in', items.map((i) => i.id)).where('mime', 'in', ['image/jpeg', 'image/png', 'image/webp'])
    .groupBy('owner_id').execute()).map((d) => [d.owner_id, Number(d.id)]) : []);
  return {
    priceMode: q.pricing,
    items: items.map((i) => {
      const p = prices.get(i.id);
      const price = p ? (q.pricing === 'cash' ? p.cashPriceRials ?? p.barterPriceRials : p.barterPriceRials ?? p.cashPriceRials) : null;
      return { id: i.id, title: i.title, kind: i.kind, unit: i.unit, section: (i.topId && tops.get(i.topId)) || i.category, supplierName: i.supplierName, priceRials: price, maxDiscountBp: p?.maxDiscountBp ?? 0, photoId: photos.get(i.id) ?? null, options: options.get(i.id) ?? [] };
    }),
    assets: await Promise.all(assets.map(async (a) => ({ ...a, freeBp: await freeShareBp(deps, a.id) }))),
  };
}

/** A quote with its lines and the barter balance (what we give against what the party gives). */
export async function getQuote(deps: Deps, actor: Actor, id: number) {
  const q = await quoteRow(deps, id);
  if (actor.kind === 'party') {
    if (q.party_id !== actor.partyId || !['sent', 'accepted', 'rejected', 'converted'].includes(q.status)) throw new NotFound('پیش‌فاکتور پیدا نشد.');
  } else requirePerm(actor, 'cases.read');
  await assertCaseVisible(deps, actor, await getCaseRow(deps, q.case_id));
  const lines = await deps.db.q.selectFrom('proforma_lines')
    .select(['id', 'kind', 'side', 'offering_id as offeringId', 'asset_id as assetId', 'share_bp as shareBp', 'title', 'unit', 'qty_x100 as qtyX100',
      'list_price_rials as listPriceRials', 'discount_bp as discountBp', 'max_discount_bp as maxDiscountBp', 'total_rials as totalRials', 'options', 'option_ids as optionIds'])
    .where('quote_id', '=', id).orderBy('id').execute();
  const party = await deps.db.q.selectFrom('parties').select('name').where('id', '=', q.party_id).executeTakeFirstOrThrow();
  const give = lines.filter((l) => l.side === 'give').reduce((s, l) => s + l.totalRials, 0);
  const take = lines.filter((l) => l.side === 'take').reduce((s, l) => s + l.totalRials, 0);
  return {
    id: q.id, caseId: q.case_id, partyId: q.party_id, partyName: party.name, priceMode: q.pricing, status: q.status as QuoteStatus,
    validUntil: q.valid_until, note: q.note, body: actor.kind === 'party' || q.status !== 'draft' ? q.body : null, sha256: q.sha256,
    sentAt: q.sent_at, decidedAt: q.decided_at, rejectReason: q.reject_reason, mine: q.created_by === actor.userId,
    lines: lines.map((l) => ({ ...l, optionIds: l.optionIds ? l.optionIds.split(',').map(Number) : [], overCap: l.discountBp > l.maxDiscountBp })),
    giveRials: give, takeRials: take, balanceRials: give - take,
  };
}

/** The quotes of a case (staff: all; a party: the ones sent to it). */
export async function quotesOfCase(deps: Deps, actor: Actor, caseId: number) {
  await assertCaseVisible(deps, actor, await getCaseRow(deps, caseId));
  let qq = deps.db.q.selectFrom('proformas as q').innerJoin('parties as p', 'p.id', 'q.party_id')
    .select(['q.id', 'q.status', 'q.party_id as partyId', 'p.name as partyName', 'q.give_rials as giveRials', 'q.take_rials as takeRials', 'q.valid_until as validUntil', 'q.created_at as createdAt'])
    .where('q.case_id', '=', caseId);
  if (actor.kind === 'party') qq = qq.where('q.party_id', '=', actor.partyId!).where('q.status', 'in', ['sent', 'accepted', 'rejected', 'converted']);
  else requirePerm(actor, 'cases.read');
  return await qq.orderBy('q.id', 'desc').execute();
}

async function draftQuote(deps: Deps, actor: Actor, id: number) {
  requirePerm(actor, 'deals.write');
  const q = await quoteRow(deps, id);
  ensure(q.status === 'draft' || q.status === 'needs_approval', 'پیش‌فاکتور فرستاده شده؛ برای تغییر، پیش‌فاکتور تازه بسازید.', 'form');
  return q;
}

async function refreshTotals(deps: Deps, id: number): Promise<void> {
  const r = await deps.db.q.selectFrom('proforma_lines')
    .select([sql<number>`COALESCE(SUM(CASE WHEN side = 'give' THEN total_rials ELSE 0 END), 0)`.as('g'), sql<number>`COALESCE(SUM(CASE WHEN side = 'take' THEN total_rials ELSE 0 END), 0)`.as('t')])
    .where('quote_id', '=', id).executeTakeFirstOrThrow();
  await deps.db.q.updateTable('proformas').set({ give_rials: Number(r.g), take_rials: Number(r.t), status: 'draft', discount_approved_by: null }).where('id', '=', id).execute();
}

/**
 * Adds a line, or sets the count of an item already in the cart (count 0 removes it). Items take today's list price;
 * an asset share is valued at the asset's base value; cash is an amount.
 */
export async function setQuoteLine(deps: Deps, actor: Actor, quoteId: number, input: LineInput): Promise<number | null> {
  return deps.db.tx(async () => {
    const q = await draftQuote(deps, actor, quoteId);
    const discount = input.discountBp ?? 0;
    ensure(Number.isInteger(discount) && discount >= 0 && discount <= 5000, 'تخفیف بین ۰ تا ۵۰ درصد است.', 'discountBp');
    let id: number | null = null;
    if (input.kind === 'offering') {
      ensure(input.offeringId, 'قلم را از منو انتخاب کنید.', 'offeringId');
      const qty = input.qty ?? 1;
      ensure(Number.isFinite(qty) && qty >= 0 && qty <= 1_000_000, 'تعداد درست نیست.', 'qty');
      const qtyX100 = Math.round(qty * 100);
      const opts = await pickOptions(deps, input.offeringId!, (input.optionIds ?? []).map(Number));
      // the same item with other options is a separate line
      let oq = deps.db.q.selectFrom('proforma_lines').select('id').where('quote_id', '=', quoteId).where('offering_id', '=', input.offeringId!);
      oq = opts.ids ? oq.where('option_ids', '=', opts.ids) : oq.where('option_ids', 'is', null);
      const old = await oq.executeTakeFirst();
      if (qtyX100 === 0) {
        if (old) await deps.db.q.deleteFrom('proforma_lines').where('id', '=', old.id).execute();
      } else {
        const o = await deps.db.q.selectFrom('offerings').select(['id', 'title', 'unit', 'active', 'supplier_party_id']).where('id', '=', input.offeringId!).executeTakeFirst();
        ensure(o && o.active, 'این قلم در منو نیست.', 'offeringId');
        ensure(o.supplier_party_id !== q.party_id, 'قلمِ خود این طرف را نمی‌شود به او پیشنهاد داد.', 'offeringId');
        const p = (await pricesOn(deps, [o.id])).get(o.id);
        const base = p ? (q.pricing === 'cash' ? p.cashPriceRials ?? p.barterPriceRials : p.barterPriceRials ?? p.cashPriceRials) : null;
        ensure(base, 'این قلم هنوز در فهرست قیمت مالی نیست.', 'offeringId');
        const list = Math.round((base * (10000 + opts.deltaBp)) / 10000);
        const total = Math.round((list * qtyX100 * (10000 - discount)) / 1_000_000);
        ensure(isValidRials(total), 'مبلغ از سقف بیشتر است.', 'qty');
        const row = { list_price_rials: list, qty_x100: qtyX100, discount_bp: discount, max_discount_bp: p!.maxDiscountBp, price_id: p!.priceId, total_rials: total };
        if (old) { await deps.db.q.updateTable('proforma_lines').set(row).where('id', '=', old.id).execute(); id = old.id; }
        else id = idOf(await deps.db.q.insertInto('proforma_lines').values({ quote_id: quoteId, kind: 'offering', side: 'give', offering_id: o.id, title: o.title, unit: o.unit, options: opts.text, option_ids: opts.ids, created_at: nowIso(deps), ...row }).executeTakeFirstOrThrow());
      }
    } else if (input.kind === 'asset') {
      ensure(input.assetId, 'دارایی را انتخاب کنید.', 'assetId');
      const a = await deps.db.q.selectFrom('assets').select(['id', 'title', 'owner_party_id', 'base_value_rials']).where('id', '=', input.assetId!).executeTakeFirst();
      ensure(a && a.owner_party_id === q.party_id, 'این دارایی مال همین طرف نیست.', 'assetId');
      const bp = input.shareBp ?? 0;
      await deps.db.q.deleteFrom('proforma_lines').where('quote_id', '=', quoteId).where('asset_id', '=', a.id).execute();
      if (bp > 0) {
        ensure(Number.isInteger(bp) && bp <= (await freeShareBp(deps, a.id)), 'این مقدار از دارایی آزاد نیست.', 'shareBp');
        const total = Math.round((a.base_value_rials * bp) / 10000);
        id = idOf(await deps.db.q.insertInto('proforma_lines').values({
          quote_id: quoteId, kind: 'asset', side: 'take', asset_id: a.id, share_bp: bp, title: `${(bp / 100).toLocaleString('fa-IR')}٪ از ${a.title}`,
          list_price_rials: a.base_value_rials, total_rials: total, created_at: nowIso(deps),
        }).executeTakeFirstOrThrow());
      }
    } else {
      const amount = input.amountRials ?? 0;
      ensure(isValidRials(amount) && amount > 0, 'مبلغ را بنویسید.', 'amountRials');
      const side = input.side === 'give' ? 'give' : 'take';
      id = idOf(await deps.db.q.insertInto('proforma_lines').values({
        quote_id: quoteId, kind: 'cash', side, title: input.title?.trim() || (side === 'take' ? 'پرداخت نقدی طرف' : 'پرداخت نقدی به طرف'), list_price_rials: amount, total_rials: amount, created_at: nowIso(deps),
      }).executeTakeFirstOrThrow());
    }
    await refreshTotals(deps, quoteId);
    return id;
  });
}

/** Removes one line of a draft quote. */
export async function removeQuoteLine(deps: Deps, actor: Actor, lineId: number): Promise<void> {
  const l = await deps.db.q.selectFrom('proforma_lines').select('quote_id').where('id', '=', lineId).executeTakeFirst();
  if (!l) throw new NotFound('قلم پیدا نشد.');
  await deps.db.tx(async () => {
    await draftQuote(deps, actor, l.quote_id);
    await deps.db.q.deleteFrom('proforma_lines').where('id', '=', lineId).execute();
    await refreshTotals(deps, l.quote_id);
  });
}

/** The quote's frozen text, from the newest approved «پیش‌فاکتور» template. */
async function renderQuote(deps: Deps, id: number): Promise<string> {
  await ensureContractTemplates(deps);
  const q = await quoteRow(deps, id);
  const c = await getCaseRow(deps, q.case_id);
  const tpl = await deps.db.q.selectFrom('contract_templates').select('body').where('key', '=', 'quote').where('status', '=', 'approved').orderBy('version', 'desc').limit(1).executeTakeFirstOrThrow();
  const party = await deps.db.q.selectFrom('parties').select('name').where('id', '=', q.party_id).executeTakeFirstOrThrow();
  const lines = await deps.db.q.selectFrom('proforma_lines').selectAll().where('quote_id', '=', id).orderBy('id').execute();
  const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 2 });
  const text = (l: (typeof lines)[number], i: number) => `${fa(i + 1)}. ${l.title}${l.options ? ` (${l.options})` : ''}${l.kind === 'offering' ? ` — ${fa(l.qty_x100 / 100)} ${l.unit ?? 'عدد'} × ${formatToman(l.list_price_rials)}${l.discount_bp ? ` — تخفیف ${fa(l.discount_bp / 100)}٪` : ''}` : ''} — ${formatToman(l.total_rials)}`;
  const give = lines.filter((l) => l.side === 'give');
  const take = lines.filter((l) => l.side === 'take');
  const block = `آنچه می‌گیرید:\n${give.map(text).join('\n') || '—'}\n\nآنچه می‌دهید:\n${take.map(text).join('\n') || '—'}`;
  const sum = (ls: typeof lines) => ls.reduce((s, l) => s + l.total_rials, 0);
  const diff = sum(give) - sum(take);
  const total = `${formatToman(sum(give))}${take.length ? ` در برابر ${formatToman(sum(take))}${diff ? ` (مابه‌التفاوت ${formatToman(Math.abs(diff))} ${diff > 0 ? 'به عهدهٔ شما' : 'به نفع شما'})` : ' (تراز)'}` : ''}`;
  return tpl.body.replaceAll('{{case_number}}', c.number).replaceAll('{{today}}', showDay(today(deps))).replaceAll('{{parties}}', `- ${party.name}`)
    .replaceAll('{{quote_lines}}', block).replaceAll('{{quote_total}}', total).replaceAll('{{valid_until}}', showDay(q.valid_until))
    .replace(/\{\{[^}]+\}\}/g, '');
}

/** Sends a draft quote; a discount above an item's cap holds it for approval instead. Returns the new status. */
export async function sendQuote(deps: Deps, actor: Actor, id: number): Promise<QuoteStatus> {
  return deps.db.tx(async () => {
    const q = await draftQuote(deps, actor, id);
    const lines = await deps.db.q.selectFrom('proforma_lines').select(['discount_bp', 'max_discount_bp', 'side']).where('quote_id', '=', id).execute();
    ensure(lines.some((l) => l.side === 'give'), 'سبد خالی است؛ دست‌کم یک قلم از منو بگذارید.', 'form');
    if (lines.some((l) => l.discount_bp > l.max_discount_bp) && !q.discount_approved_by) {
      await deps.db.q.updateTable('proformas').set({ status: 'needs_approval' }).where('id', '=', id).execute();
      await caseEvent(deps, actor, q.case_id, 'quote', 'پیش‌فاکتور با تخفیف بیش از سقف، منتظر تأیید مالی است.');
      return 'needs_approval';
    }
    const body = await renderQuote(deps, id);
    await deps.db.q.updateTable('proformas').set({ status: 'sent', body, sha256: sha256(body), sent_at: nowIso(deps) }).where('id', '=', id).execute();
    await caseEvent(deps, actor, q.case_id, 'quote', 'پیش‌فاکتور برای طرف فرستاده شد.');
    await audit(deps, actor, 'quote.send', 'quote', id);
    return 'sent';
  });
}

/** Finance approves a discount above the cap (not the quote's author), which also sends it. */
export async function approveQuoteDiscount(deps: Deps, actor: Actor, id: number): Promise<void> {
  requirePerm(actor, 'prices.write');
  const q = await quoteRow(deps, id);
  ensure(q.status === 'needs_approval', 'این پیش‌فاکتور منتظر تأیید تخفیف نیست.', 'form');
  ensure(q.created_by !== actor.userId, 'تخفیف را نفر دوم تأیید می‌کند.', 'form');
  await deps.db.q.updateTable('proformas').set({ discount_approved_by: actor.userId }).where('id', '=', id).execute();
  await audit(deps, actor, 'quote.discount', 'quote', id);
  const body = await renderQuote(deps, id);
  await deps.db.q.updateTable('proformas').set({ status: 'sent', body, sha256: sha256(body), sent_at: nowIso(deps) }).where('id', '=', id).execute();
  await caseEvent(deps, actor, q.case_id, 'quote', 'تخفیف تأیید و پیش‌فاکتور فرستاده شد.');
}

/** The party accepts or rejects a quote sent to it (and only that). */
export async function decideQuote(deps: Deps, actor: Actor, id: number, accept: boolean, reason?: string): Promise<void> {
  if (actor.kind !== 'party' || !actor.partyId) throw new Forbidden();
  await deps.db.tx(async () => {
    const q = await quoteRow(deps, id);
    if (q.party_id !== actor.partyId || !['sent', 'accepted', 'rejected', 'converted'].includes(q.status)) throw new NotFound('پیش‌فاکتور پیدا نشد.');
    ensure(q.status === 'sent', 'دربارهٔ این پیش‌فاکتور تصمیم گرفته شده.', 'form');
    ensure(!q.valid_until || q.valid_until >= today(deps), 'اعتبار این پیش‌فاکتور تمام شده؛ از کارشناس پرونده پیش‌فاکتور تازه بخواهید.', 'form');
    await deps.db.q.updateTable('proformas').set({ status: accept ? 'accepted' : 'rejected', decided_at: nowIso(deps), decided_by: actor.userId, reject_reason: accept ? null : reason?.trim().slice(0, 500) || null }).where('id', '=', id).execute();
    await caseEvent(deps, actor, q.case_id, 'quote', accept ? 'طرف پیش‌فاکتور را پذیرفت.' : 'طرف پیش‌فاکتور را رد کرد.');
    await audit(deps, actor, accept ? 'quote.accept' : 'quote.reject', 'quote', id);
  });
}

/** Withdraws a draft or sent quote that is no longer wanted. */
export async function withdrawQuote(deps: Deps, actor: Actor, id: number): Promise<void> {
  requirePerm(actor, 'deals.write');
  const q = await quoteRow(deps, id);
  ensure(['draft', 'needs_approval', 'sent'].includes(q.status), 'این پیش‌فاکتور دیگر قابل پس گرفتن نیست.', 'form');
  await deps.db.q.updateTable('proformas').set({ status: 'withdrawn' }).where('id', '=', id).execute();
  await caseEvent(deps, actor, q.case_id, 'quote', 'پیش‌فاکتور پس گرفته شد.');
}

/**
 * Turns an accepted quote into legs of the case's draft deal: each item from its supplier to the party; each asset share or cash
 * the party gives goes to the supplier when one supplier is in the cart, else to the company (as intermediary). Returns the deal id.
 */
export async function convertQuote(deps: Deps, actor: Actor, id: number): Promise<number> {
  requirePerm(actor, 'deals.write');
  return deps.db.tx(async () => {
  const q = await quoteRow(deps, id);
  ensure(q.status === 'accepted', 'فقط پیش‌فاکتور پذیرفته‌شده به معامله تبدیل می‌شود.', 'form');
  const lines = await deps.db.q.selectFrom('proforma_lines as l').leftJoin('offerings as o', 'o.id', 'l.offering_id')
    .select(['l.id', 'l.kind', 'l.side', 'l.offering_id', 'l.asset_id', 'l.share_bp', 'l.title', 'l.unit', 'l.qty_x100', 'l.total_rials', 'l.options', 'o.supplier_party_id', 'o.kind as offering_kind'])
    .where('l.quote_id', '=', id).orderBy('l.id').execute();
  const suppliers = [...new Set(lines.filter((l) => l.supplier_party_id).map((l) => l.supplier_party_id!))];
  for (const s of suppliers) await joinCase(deps, actor, q.case_id, s, 'supplier');
  let deal = await dealOfCase(deps, q.case_id);
  const dealId = deal ? deal.id : await createDeal(deps, actor, q.case_id);
  deal = await dealOfCase(deps, q.case_id);
  ensure(deal && deal.status === 'draft', 'معاملهٔ این پرونده دیگر پیش‌نویس نیست.', 'form');
  const counter = suppliers.length === 1 ? suppliers[0]! : (await deps.db.q.selectFrom('parties').select('id').where('is_platform', '=', 1).executeTakeFirstOrThrow()).id;
  if (counter !== suppliers[0]) await joinCase(deps, actor, q.case_id, counter, 'platform');
  for (const l of lines) {
    if (l.kind === 'offering') {
      const qty = l.qty_x100 / 100;
      if (l.offering_kind === 'package') {
        // a package becomes its goods and service legs (retention applies to the service); their values follow the quoted total
        const ids = await addLeg(deps, actor, dealId, { fromPartyId: l.supplier_party_id!, toPartyId: q.party_id, offeringId: l.offering_id!, quantity: qty });
        const legs = await deps.db.q.selectFrom('deal_legs').select(['id', 'value_rials']).where('id', 'in', ids).orderBy('id').execute();
        const base = legs.reduce((s, x) => s + x.value_rials, 0);
        let left = l.total_rials;
        for (const [i, x] of legs.entries()) {
          const v = i === legs.length - 1 ? left : base > 0 ? Math.round((x.value_rials * l.total_rials) / base) : Math.floor(l.total_rials / legs.length);
          left -= v;
          await deps.db.q.updateTable('deal_legs').set({ value_rials: v }).where('id', '=', x.id).execute();
        }
      }
      else await addLeg(deps, actor, dealId, { fromPartyId: l.supplier_party_id!, toPartyId: q.party_id, offeringId: l.offering_id!, quantity: qty, unit: l.unit ?? undefined, valueRials: l.total_rials, ...(l.options ? { title: `${l.title} (${l.options})` } : {}) });
    } else if (l.kind === 'asset') {
      await addLeg(deps, actor, dealId, { fromPartyId: q.party_id, toPartyId: counter, kind: 'asset_share', assetId: l.asset_id!, shareBp: l.share_bp!, valueRials: l.total_rials });
    } else {
      await addLeg(deps, actor, dealId, l.side === 'take'
        ? { fromPartyId: q.party_id, toPartyId: counter, kind: 'cash', title: l.title, valueRials: l.total_rials }
        : { fromPartyId: counter, toPartyId: q.party_id, kind: 'cash', title: l.title, valueRials: l.total_rials });
    }
  }
  await deps.db.q.updateTable('proformas').set({ status: 'converted' }).where('id', '=', id).execute();
  await caseEvent(deps, actor, q.case_id, 'quote', 'پیش‌فاکتور به اقلام معامله تبدیل شد.');
  await audit(deps, actor, 'quote.convert', 'quote', id, { dealId });
  return dealId;
  });
}
