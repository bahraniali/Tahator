/**
 * Deals: the structure of a barter or purchase — its legs (goods, services, cash, a share of an asset), their balance,
 * valuations, the risk committee's decision, guarantees and the locking of assets.
 *
 * Rules: a leg moves value from one case party to another; a deal is balanced when every party gives exactly what it gets;
 * an automatic cash «difference» leg closes the gap; a package offering becomes one leg per goods line and per service line,
 * because they are delivered and approved separately; a share of an asset is committed inside one write-locked transaction,
 * so the same unit is never promised twice; only a draft deal changes; the committee approves a balanced deal and must write
 * a reason when a party is above its limit; an asset share needs a valuation younger than its validity (3 months by default).
 * Never: edits an approved deal's legs (a change goes back to the terms); commits more than 100 % of an asset.
 */
import { audit, requirePerm, nowIso, today, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { assertCaseVisible, caseEvent, endCase, getCaseRow, sendBack, onEnterStage, registerGate, moveOnIfReady, CLOSED, type CaseRow } from '../board/cases.ts';
import { commitShare, freeShareBp } from '../projects/projects.ts';
import { platformPartyId } from '../parties/parties.ts';
import { limitBreaches } from '../qualification/qualification.ts';
import { dealBalances } from '../ledger/ledger.ts';
import { isValidRials, FULL_SHARE_BP } from '../../../../shared/money.ts';
import { mapAsync, everyAsync } from '../../lib/async.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';
import { convert } from '../ledger/currencies.ts';
import { validPropertyValuation } from './mandates.ts';
import { freeQuantityX100, priceOfDay, quantityAsset, quantityToBp, quantityValue } from '../projects/assetPrices.ts';

export type LegKind = 'goods' | 'service' | 'cash' | 'asset_share' | 'credit';
export type DealKind = 'barter' | 'purchase' | 'buy_share' | 'guarantee' | 'full_intermediary';
export type ValuationMethod = 'fixed' | 'indexed' | 'area';

export interface DealRow { id: number; case_id: number; kind: DealKind; valuation_method: ValuationMethod; index_name: string | null; index_base: number | null; status: string; linked_deal_id: number | null; created_at: string }
export interface LegRow { id: number; deal_id: number; from_party_id: number; to_party_id: number; kind: LegKind; title: string; offering_id: number | null; asset_id: number | null; share_bp: number | null; quantity: number | null; quantity_x100?: number | null; unit: string | null; area_m2_x100: number | null; value_rials: number; due_day: string | null; condition_text: string | null; auto_balance: number; currency?: string | null; amount_minor?: number | null; rate_rials?: number | null; settle_rate_rials?: number | null }

const DEAL_COLUMNS = ['id', 'case_id', 'kind', 'valuation_method', 'index_name', 'index_base', 'status', 'linked_deal_id', 'created_at'] as const;

/** One deal by id; NotFound when missing. */
export async function getDeal(deps: Deps, dealId: number): Promise<DealRow> {
  const d = await deps.db.q.selectFrom('deals').select(DEAL_COLUMNS).where('id', '=', dealId).executeTakeFirst();
  if (!d) throw new NotFound('معامله پیدا نشد.');
  return d as DealRow;
}

/** The live (not cancelled) deal of a case, if any. */
export async function dealOfCase(deps: Deps, caseId: number): Promise<DealRow | undefined> {
  return (await deps.db.q.selectFrom('deals').select(DEAL_COLUMNS).where('case_id', '=', caseId).where('status', '<>', 'cancelled')
    .orderBy('id', 'desc').limit(1).executeTakeFirst()) as DealRow | undefined;
}

/** The legs of a deal in entry order. */
export async function legsOf(deps: Deps, dealId: number): Promise<LegRow[]> {
  return (await deps.db.q.selectFrom('deal_legs').selectAll().where('deal_id', '=', dealId).orderBy('id').execute()) as LegRow[];
}

/** The deals an agreement's gates look at: its live deal. */
export async function dealIdsForCase(deps: Deps, c: CaseRow): Promise<number[]> {
  const d = await dealOfCase(deps, c.id);
  return d ? [d.id] : [];
}

function assertDraft(d: DealRow): void {
  ensure(d.status === 'draft', 'معامله تأیید شده؛ برای تغییر، پرونده را به ساختاردهی برگردانید.', 'form');
}

async function assertCaseParty(deps: Deps, caseId: number, partyId: number, field: string): Promise<void> {
  const inCase = await deps.db.q.selectFrom('case_parties').select('case_id').where('case_id', '=', caseId).where('party_id', '=', partyId).executeTakeFirst();
  if (!inCase) throw new DomainError('این طرف در توافق نیست؛ اول اضافه‌اش کنید.', field);
}

/** Starts the deal of a case (one live deal per case). */
export async function createDeal(deps: Deps, actor: Actor, caseId: number, input: { valuationMethod?: ValuationMethod; indexName?: string; indexBase?: number } = {}): Promise<number> {
  requirePerm(actor, 'deals.write');
  return deps.db.tx(async () => {
    const c = await getCaseRow(deps, caseId);
    ensure(c.status === 'active', 'این پرونده بسته است.', 'form');
    ensure(c.stage_key === 'terms', 'معامله فقط در مرحلهٔ «شرایط توافق» ساخته می‌شود.', 'form');
    ensure(!(await dealOfCase(deps, caseId)), 'این پرونده معامله دارد.', 'form');
    const method = input.valuationMethod ?? 'fixed';
    ensure(['fixed', 'indexed', 'area'].includes(method), 'روش ارزش‌گذاری را انتخاب کنید.', 'valuationMethod');
    if (method === 'indexed') ensure(input.indexName?.trim(), 'نام شاخص تعدیل را بنویسید.', 'indexName');
    const kind: DealKind = c.kind === 'purchase' ? 'purchase' : c.kind === 'intermediary' ? 'full_intermediary' : 'barter';
    const id = idOf(await deps.db.q.insertInto('deals').values({
      case_id: caseId, kind, valuation_method: method, index_name: input.indexName?.trim() ?? null, index_base: input.indexBase ?? null, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await caseEvent(deps, actor, caseId, 'deal', 'ساختار معامله شروع شد.');
    return id;
  });
}

export interface LegInput { currency?: string; amountMinor?: number; fromPartyId: number; toPartyId: number; kind?: LegKind; title?: string; offeringId?: number; assetId?: number; shareBp?: number; assetQuantity?: number; quantity?: number; unit?: string; areaM2?: number; valueRials?: number; dueDay?: string; condition?: string }

/** Adds a leg (or, for a package offering, one leg per line). Returns the new leg ids. */
export async function addLeg(deps: Deps, actor: Actor, dealId: number, input: LegInput): Promise<number[]> {
  requirePerm(actor, 'deals.write');
  return deps.db.tx(async () => {
    const d = await getDeal(deps, dealId);
    assertDraft(d);
    const c = await getCaseRow(deps, d.case_id);
    ensure(input.fromPartyId !== input.toPartyId, 'دهنده و گیرنده نمی‌توانند یکی باشند.', 'toPartyId');
    const platform = await platformPartyId(deps);
    for (const [pid, field] of [[input.fromPartyId, 'fromPartyId'], [input.toPartyId, 'toPartyId']] as const) {
      if (pid !== platform || d.kind !== 'full_intermediary') await assertCaseParty(deps, c.id, pid, field);
    }
    if (input.dueDay !== undefined) ensure(/^\d{4}-\d{2}-\d{2}$/.test(input.dueDay), 'تاریخ سررسید را به شکل ۲۰۲۷-۰۳-۲۰ بنویسید.', 'dueDay');
    // a foreign-currency amount is booked in rials at today's rate and keeps the amount and the rate (0026)
    const fx = input.currency ? await convert(deps, input.currency, input.amountMinor ?? 0) : null;
    if (fx) input = { ...input, valueRials: fx.rials };
    const insert = async (kind: LegKind, title: string, valueRials: number, extra: Partial<LegRow> = {}) => idOf(await deps.db.q.insertInto('deal_legs').values({
      deal_id: dealId, from_party_id: input.fromPartyId, to_party_id: input.toPartyId, kind, title, offering_id: extra.offering_id ?? null, asset_id: extra.asset_id ?? null,
      share_bp: extra.share_bp ?? null, quantity: input.quantity ?? null, quantity_x100: extra.quantity_x100 ?? null, unit: extra.unit ?? input.unit ?? null, area_m2_x100: extra.area_m2_x100 ?? null, value_rials: valueRials,
      due_day: input.dueDay ?? null, condition_text: input.condition?.trim() || null, auto_balance: extra.auto_balance ?? 0, created_at: nowIso(deps),
      currency: fx ? fx.currency.code : null, amount_minor: fx ? input.amountMinor! : null, rate_rials: fx ? fx.rate : null,
    }).executeTakeFirstOrThrow());

    if (input.offeringId) {
      const o = await deps.db.q.selectFrom('offerings').select(['id', 'supplier_party_id', 'kind', 'title', 'barter_price_rials', 'cash_price_rials', 'review_status']).where('id', '=', input.offeringId).executeTakeFirst();
      if (o) ensure(o.review_status === 'ok', 'این قلم را خود تأمین‌کننده ثبت کرده و هنوز کارشناس تأییدش نکرده است.', 'offeringId');
      if (!o) throw new NotFound('کالا یا خدمت پیدا نشد.');
      ensure(o.supplier_party_id === input.fromPartyId, 'این کالا یا خدمت مال طرف دهنده نیست.', 'offeringId');
      if (o.kind === 'package') {
        const lines = await deps.db.q.selectFrom('offering_lines').select(['line_kind', 'title', 'price_rials']).where('offering_id', '=', o.id).orderBy('id').execute();
        const ids = await mapAsync(lines, (l) => insert(l.line_kind as LegKind, `${o.title} — ${l.title}`, l.price_rials * (input.quantity ?? 1), { offering_id: o.id }));
        await caseEvent(deps, actor, c.id, 'deal', `بسته «${o.title}» به ${ids.length.toLocaleString('fa-IR')} قلم کالا و خدمت تبدیل شد.`);
        return ids;
      }
      const value = input.valueRials ?? (o.barter_price_rials ?? o.cash_price_rials ?? 0) * (input.quantity ?? 1);
      ensure(isValidRials(value) && value > 0, 'ارزش قلم را وارد کنید.', 'valueRials');
      return [await insert(o.kind as LegKind, input.title?.trim() || o.title, value, { offering_id: o.id })];
    }

    const kind = input.kind;
    ensure(kind && ['goods', 'service', 'cash', 'asset_share', 'credit'].includes(kind), 'نوع قلم را انتخاب کنید.', 'kind');
    if (kind === 'asset_share' && input.assetId) {
      const qa = await quantityAsset(deps, input.assetId);
      if (qa) return [await addQuantityLeg(deps, dealId, input, qa, insert)];
    }
    const value = input.valueRials ?? 0;
    ensure(isValidRials(value) && value > 0, 'ارزش قلم را وارد کنید.', 'valueRials');
    if (kind === 'asset_share') {
      ensure(input.assetId, 'دارایی را انتخاب کنید.', 'assetId');
      const a = await ownAsset(deps, input);
      ensure(await validPropertyValuation(deps, input.assetId!), 'این ملک کارشناسی معتبر ندارد؛ اول ارزیاب ارزش و تاریخ اعتبار را ثبت کند.', 'assetId');
      const bp = input.shareBp ?? FULL_SHARE_BP;
      ensure(Number.isInteger(bp) && bp > 0 && bp <= FULL_SHARE_BP, 'سهم باید بین ۰ و ۱۰۰ درصد باشد.', 'shareBp');
      const inDeal = Number((await deps.db.q.selectFrom('deal_legs').select(sql<number>`COALESCE(SUM(share_bp), 0)`.as('s'))
        .where('deal_id', '=', dealId).where('asset_id', '=', input.assetId!).executeTakeFirstOrThrow()).s);
      const free = (await freeShareBp(deps, input.assetId!)) - inDeal;
      ensure(bp <= free, free <= 0 ? 'دارایی کامل واگذار شده یا در همین معامله است.' : `فقط ${(free / 100).toLocaleString('fa-IR')} درصد از این دارایی آزاد است.`, 'shareBp');
      if (d.valuation_method === 'area') ensure(input.areaM2 && input.areaM2 > 0, 'در روش متراژ ثابت، متراژ سهم را بنویسید.', 'areaM2');
      return [await insert('asset_share', input.title?.trim() || `${(bp / 100).toLocaleString('fa-IR')}٪ از ${a.title}`, value, { asset_id: input.assetId!, share_bp: bp, area_m2_x100: input.areaM2 ? Math.round(input.areaM2 * 100) : null })];
    }
    ensure(input.title?.trim(), 'عنوان قلم را بنویسید.', 'title');
    return [await insert(kind!, input.title!.trim(), value)];
  });
}
/** The asset of an asset leg, checked: it exists, its owner gives it for barter, and it belongs to the giving side. */
async function ownAsset(deps: Deps, input: LegInput) {
  const a = await deps.db.q.selectFrom('assets').select(['owner_party_id', 'title', 'status', 'tradable', 'review_status']).where('id', '=', input.assetId!).executeTakeFirst();
  if (!a) throw new NotFound('دارایی پیدا نشد.');
  ensure(a.review_status === 'ok', 'این دارایی را خود طرف ثبت کرده و هنوز کارشناس تأییدش نکرده است.', 'assetId');
  ensure(!!a.tradable, 'سازنده این دارایی را برای تهاتر نمی‌دهد.', 'assetId');
  ensure(a.owner_party_id === input.fromPartyId, 'این دارایی مال طرف دهنده نیست.', 'assetId');
  return a;
}

/**
 * A share of a coin, gold or currency asset by quantity (0047): the quantity must be free (outside this deal too), the value is the price of
 * the day times the quantity unless one is typed, and share_bp is derived from the quantity.
 */
async function addQuantityLeg(deps: Deps, dealId: number, input: LegInput, qa: { totalX100: number; typeId: number; unit: string },
  insert: (kind: LegKind, title: string, valueRials: number, extra?: Partial<LegRow>) => Promise<number>): Promise<number> {
  const a = await ownAsset(deps, input);
  const qty = Math.round((input.assetQuantity ?? 0) * 100);
  ensure(qty > 0, `تعداد یا مقدار را به ${qa.unit} بنویسید.`, 'assetQuantity');
  const inDeal = await deps.db.q.selectFrom('deal_legs').select([sql<number>`COALESCE(SUM(quantity_x100), 0)`.as('q'), sql<number>`COALESCE(SUM(share_bp), 0)`.as('bp')])
    .where('deal_id', '=', dealId).where('asset_id', '=', input.assetId!).executeTakeFirstOrThrow();
  const freeQ = (await freeQuantityX100(deps, input.assetId!, qa.totalX100)) - Number(inDeal.q);
  const freeBp = (await freeShareBp(deps, input.assetId!)) - Number(inDeal.bp);
  const show = (x: number) => (x / 100).toLocaleString('fa-IR');
  ensure(qty <= freeQ && freeBp > 0, freeQ <= 0 || freeBp <= 0 ? 'دارایی کامل واگذار شده یا در همین معامله است.' : `فقط ${show(freeQ)} ${qa.unit} از این دارایی آزاد است.`, 'assetQuantity');
  let value = input.valueRials;
  if (value === undefined) {
    const p = await priceOfDay(deps, qa.typeId);
    ensure(p, 'قیمت روز این دارایی ثبت نشده؛ اول قیمت روز را در «انواع دارایی» بگذارید، یا ارزش را خودتان بنویسید.', 'valueRials');
    value = quantityValue(qty, p!.priceRials);
  }
  ensure(isValidRials(value) && value > 0, 'ارزش قلم را وارد کنید.', 'valueRials');
  return insert('asset_share', input.title?.trim() || `${show(qty)} ${qa.unit} از ${a.title}`, value,
    { asset_id: input.assetId!, share_bp: quantityToBp(qty, qa.totalX100, freeQ, freeBp), quantity_x100: qty, unit: qa.unit });
}

// the «legs» task ticks itself once the deal has a leg (see the task checks at the end of this file)

/** Removes a leg from a draft deal. */
export async function removeLeg(deps: Deps, actor: Actor, legId: number): Promise<void> {
  requirePerm(actor, 'deals.write');
  await deps.db.tx(async () => {
    const l = await deps.db.q.selectFrom('deal_legs').select('deal_id').where('id', '=', legId).executeTakeFirst();
    if (!l) throw new NotFound('قلم پیدا نشد.');
    assertDraft(await getDeal(deps, l.deal_id));
    await deps.db.q.deleteFrom('deal_legs').where('id', '=', legId).execute();
  });
}

/** What each party gives and gets in a deal; balanced when every net is zero. */
export async function dealBalance(deps: Deps, dealId: number) {
  const parties = new Map<number, { partyId: number; name: string; givesRials: number; getsRials: number; netRials: number }>();
  const legs = await deps.db.q.selectFrom('deal_legs as l').innerJoin('parties as f', 'f.id', 'l.from_party_id').innerJoin('parties as t', 't.id', 'l.to_party_id')
    .select(['l.from_party_id', 'l.to_party_id', 'l.value_rials', 'f.name as from_name', 't.name as to_name']).where('l.deal_id', '=', dealId).orderBy('l.id').execute();
  for (const l of legs) {
    const f = parties.get(l.from_party_id) ?? { partyId: l.from_party_id, name: l.from_name, givesRials: 0, getsRials: 0, netRials: 0 };
    const t = parties.get(l.to_party_id) ?? { partyId: l.to_party_id, name: l.to_name, givesRials: 0, getsRials: 0, netRials: 0 };
    f.givesRials += l.value_rials;
    t.getsRials += l.value_rials;
    parties.set(f.partyId, f);
    parties.set(t.partyId, t);
  }
  const list = [...parties.values()].map((p) => ({ ...p, netRials: p.getsRials - p.givesRials }));
  return { balanced: list.length > 0 && list.every((p) => p.netRials === 0), parties: list };
}

/** Replaces the automatic difference legs with cash legs that make every party's net zero. */
export async function balanceDeal(deps: Deps, actor: Actor, dealId: number): Promise<number> {
  requirePerm(actor, 'deals.write');
  return deps.db.tx(async () => {
    const d = await getDeal(deps, dealId);
    assertDraft(d);
    await deps.db.q.deleteFrom('deal_legs').where('deal_id', '=', dealId).where('auto_balance', '=', 1).execute();
    const b = await dealBalance(deps, dealId);
    ensure(b.parties.length >= 2, 'اول اقلام دو طرف را تعریف کنید.', 'form');
    const payers = b.parties.filter((p) => p.netRials > 0).map((p) => ({ ...p })).sort((x, y) => y.netRials - x.netRials);
    const payees = b.parties.filter((p) => p.netRials < 0).map((p) => ({ ...p, netRials: -p.netRials })).sort((x, y) => y.netRials - x.netRials);
    let added = 0;
    while (payers.length && payees.length) {
      const p = payers[0]!;
      const q = payees[0]!;
      const amount = Math.min(p.netRials, q.netRials);
      await deps.db.q.insertInto('deal_legs').values({
        deal_id: dealId, from_party_id: p.partyId, to_party_id: q.partyId, kind: 'cash', title: `مابه‌التفاوت نقدی ${p.name} به ${q.name}`, value_rials: amount, auto_balance: 1, created_at: nowIso(deps),
      }).execute();
      added++;
      p.netRials -= amount;
      q.netRials -= amount;
      if (p.netRials === 0) payers.shift();
      if (q.netRials === 0) payees.shift();
    }
    await caseEvent(deps, actor, d.case_id, 'deal', added ? `معامله با ${added.toLocaleString('fa-IR')} قلم مابه‌التفاوت نقدی تراز شد.` : 'معامله از قبل تراز بود.');
    return added;
  });
}

/** Records an appraiser's valuation; a valuation of a leg in a draft deal sets the leg's value. */
export async function recordValuation(deps: Deps, actor: Actor, dealId: number, input: { subjectType: 'asset' | 'leg'; subjectId: number; valueRials: number; note?: string }): Promise<number> {
  requirePerm(actor, 'valuation.write');
  ensure(isValidRials(input.valueRials) && input.valueRials > 0, 'ارزش را درست وارد کنید.', 'valueRials');
  return deps.db.tx(async () => {
    const d = await getDeal(deps, dealId);
    if (input.subjectType === 'leg') {
      const l = await deps.db.q.selectFrom('deal_legs').select('id').where('id', '=', input.subjectId).where('deal_id', '=', dealId).executeTakeFirst();
      if (!l) throw new NotFound('قلم پیدا نشد.');
      assertDraft(d);
      await deps.db.q.updateTable('deal_legs').set({ value_rials: input.valueRials }).where('id', '=', input.subjectId).execute();
    } else if (!(await deps.db.q.selectFrom('assets').select('id').where('id', '=', input.subjectId).executeTakeFirst())) {
      throw new NotFound('دارایی پیدا نشد.');
    }
    const id = idOf(await deps.db.q.insertInto('valuations').values({
      subject_type: input.subjectType, subject_id: input.subjectId, method: d.valuation_method, value_rials: input.valueRials, index_name: d.index_name, index_base: d.index_base,
      note: input.note?.trim() || null, appraiser_user_id: actor.userId, day: today(deps), created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await audit(deps, actor, 'valuation.record', input.subjectType, input.subjectId, { valueRials: input.valueRials });
    return id;
  });
}

/** The risk committee's decision on a deal at the committee stage. */
export async function committeeDecide(deps: Deps, actor: Actor, dealId: number, input: { decision: 'approve' | 'revise' | 'reject'; conditions?: string }): Promise<void> {
  requirePerm(actor, 'committee.decide');
  ensure(['approve', 'revise', 'reject'].includes(input.decision), 'تصمیم را انتخاب کنید.', 'decision');
  await deps.db.tx(async () => {
    const d = await getDeal(deps, dealId);
    const c = await getCaseRow(deps, d.case_id);
    ensure(c.status === 'active' && c.stage_key === 'approval', 'این توافق در مرحلهٔ «تأیید» نیست.', 'decision');
    assertDraft(d);
    const conditions = input.conditions?.trim() || null;
    if (input.decision === 'approve') {
      ensure((await dealBalance(deps, dealId)).balanced, 'معامله تراز نیست و تأیید نمی‌شود.', 'decision');
      const breaches = await limitBreaches(deps, dealId);
      if (breaches.length) ensure(conditions, `${breaches.join(' ')} برای تأیید، دلیل و شرط کمیته را بنویسید.`, 'conditions');
    } else ensure(conditions, input.decision === 'revise' ? 'بنویسید چه چیزی باید اصلاح شود.' : 'دلیل رد را بنویسید.', 'conditions');
    await deps.db.q.insertInto('committee_decisions').values({ case_id: c.id, deal_id: dealId, decision: input.decision, conditions, decided_by: actor.userId, by_role: 'committee', at: nowIso(deps) }).execute();
    await audit(deps, actor, `committee.${input.decision}`, 'deal', dealId);
    if (input.decision === 'approve') {
      await deps.db.q.updateTable('deals').set({ status: 'approved' }).where('id', '=', dealId).execute();
      await caseEvent(deps, actor, c.id, 'committee', `کمیته معامله را تأیید کرد${conditions ? `؛ شرط: ${conditions}` : ''}.`);
      await moveOnIfReady(deps, actor, c.id, 'approval');
    } else if (input.decision === 'revise') {
      await sendBack(deps, actor, c.id, 'terms', `کمیته اصلاح خواست: ${conditions}`);
    } else {
      await endCase(deps, actor, c.id, 'rejected', `کمیته رد کرد: ${conditions}`);
    }
  });
}

/** Commits every asset share of an approved deal (inside one write-locked transaction). Returns the number newly committed. */
export async function lockAssets(deps: Deps, actor: Actor, dealId: number): Promise<number> {
  requirePerm(actor, 'deals.write');
  return commitDealShares(deps, actor, dealId);
}

async function shareOfLegExists(deps: Deps, dealId: number, l: LegRow): Promise<boolean> {
  return !!(await deps.db.q.selectFrom('asset_shares').select('id')
    .where('deal_id', '=', dealId).where('asset_id', '=', l.asset_id!).where('party_id', '=', l.to_party_id).where('status', 'not in', ['cancelled', 'transferred']).executeTakeFirst());
}

/** The locking itself, also run by contract signing inside its own transaction. */
export async function commitDealShares(deps: Deps, actor: Actor, dealId: number): Promise<number> {
  return deps.db.tx(async () => {
    const d = await getDeal(deps, dealId);
    ensure(['approved', 'contracted', 'executing'].includes(d.status), 'دارایی فقط پس از تأیید کمیته قفل می‌شود.', 'form');
    let n = 0;
    for (const l of (await legsOf(deps, dealId)).filter((x) => x.kind === 'asset_share')) {
      if (await shareOfLegExists(deps, dealId, l)) continue;
      await commitShare(deps, { assetId: l.asset_id!, partyId: l.to_party_id, shareBp: l.share_bp!, dealId, quantityX100: l.quantity_x100 ?? null });
      n++;
    }
    if (n) await caseEvent(deps, actor, d.case_id, 'lock', `${n.toLocaleString('fa-IR')} سهم دارایی به نام گیرنده‌ها قفل شد.`);
    return n;
  });
}

async function allSharesLocked(deps: Deps, dealId: number): Promise<boolean> {
  return everyAsync((await legsOf(deps, dealId)).filter((x) => x.kind === 'asset_share'), (l) => shareOfLegExists(deps, dealId, l));
}

export type GuaranteeKind = 'cheque' | 'promissory_note' | 'bank_guarantee' | 'power_of_attorney' | 'platform_guarantee';

/** Records a guarantee a party has handed over for a deal. */
export async function addGuarantee(deps: Deps, actor: Actor, dealId: number, input: { partyId: number; kind: GuaranteeKind; amountRials: number; dueDay?: string; reference?: string }): Promise<number> {
  requirePerm(actor, 'guarantees.write');
  ensure(['cheque', 'promissory_note', 'bank_guarantee', 'power_of_attorney'].includes(input.kind), 'نوع ضمانت را انتخاب کنید.', 'kind');
  ensure(isValidRials(input.amountRials) && input.amountRials > 0, 'مبلغ ضمانت را وارد کنید.', 'amountRials');
  const { id, caseId } = await deps.db.tx(async () => {
    const d = await getDeal(deps, dealId);
    await assertCaseParty(deps, d.case_id, input.partyId, 'partyId');
    const id = idOf(await deps.db.q.insertInto('guarantees').values({
      deal_id: dealId, party_id: input.partyId, kind: input.kind, amount_rials: input.amountRials, due_day: input.dueDay ?? null, reference: input.reference?.trim() || null, created_at: nowIso(deps),
    }).executeTakeFirstOrThrow());
    await audit(deps, actor, 'guarantee.add', 'deal', dealId, { kind: input.kind });
    await caseEvent(deps, actor, d.case_id, 'guarantee', 'ضمانت ثبت شد.');
    return { id, caseId: d.case_id };
  });
  // a guarantee received after signing is the last record the contract stage waits for: execution starts once
  await moveOnIfReady(deps, actor, caseId, 'contract');
  return id;
}

/** Gives a guarantee back (at handover, or when a deal is cancelled without fault). */
export async function releaseGuarantee(deps: Deps, actor: Actor, guaranteeId: number): Promise<void> {
  requirePerm(actor, 'guarantees.write');
  await deps.db.tx(async () => {
    const g = await deps.db.q.selectFrom('guarantees').select(['id', 'deal_id', 'status']).where('id', '=', guaranteeId).forUpdate().executeTakeFirst();
    if (!g) throw new NotFound('ضمانت پیدا نشد.');
    ensure(g.status === 'held', 'این ضمانت قبلاً آزاد یا ضبط شده است.', 'form');
    const d = await getDeal(deps, g.deal_id);
    const c = await getCaseRow(deps, d.case_id);
    ensure(['settlement'].includes(c.stage_key) || c.status !== 'active' || d.status === 'cancelled', 'ضمانت فقط پس از تحویل آزاد می‌شود.', 'form');
    await deps.db.q.updateTable('guarantees').set({ status: 'released' }).where('id', '=', g.id).execute();
    await audit(deps, actor, 'guarantee.release', 'guarantee', g.id);
  });
}

/** The deal page of a case: legs with names, balance, valuations, decisions, guarantees, contracts and choices for new legs. */
export async function getDealForCase(deps: Deps, actor: Actor, caseId: number) {
  const c = await getCaseRow(deps, caseId);
  await assertCaseVisible(deps, actor, c);
  const q = deps.db.q;
  const parties = await q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id')
    .select(['p.id as partyId', 'p.name', 'cp.side']).where('cp.case_id', '=', caseId).orderBy('cp.side').execute();
  const partyIds = parties.length ? parties.map((p) => p.partyId) : [0];
  const d = await dealOfCase(deps, caseId);
  const assets = await q.selectFrom('assets as a').select(['a.id', 'a.title', 'a.kind', 'a.owner_party_id as ownerPartyId', 'a.base_value_rials as baseValueRials', 'a.status', 'a.area_m2_x100 as areaM2x100'])
    .where('a.owner_party_id', 'in', partyIds).where('a.status', '<>', 'transferred').where('a.review_status', '=', 'ok').orderBy('a.id').execute();
  const base = {
    caseId, caseKind: c.kind, stageKey: c.stage_key, parties,
    assets: await mapAsync(assets, async (a) => {
      const qa = await quantityAsset(deps, a.id);
      // a coin, gold or currency asset is given by quantity, at the price of the day (0047)
      const byQty = qa ? { unit: qa.unit, quantityX100: qa.totalX100, freeQtyX100: await freeQuantityX100(deps, a.id, qa.totalX100), price: await priceOfDay(deps, qa.typeId) } : null;
      return { ...a, freeBp: await freeShareBp(deps, a.id), byQty };
    }),
    offerings: await q.selectFrom('offerings').select(['id', 'title', 'kind', 'supplier_party_id as supplierPartyId', 'barter_price_rials as barterPriceRials', 'cash_price_rials as cashPriceRials'])
      .where('active', '=', 1).where('review_status', '=', 'ok').where('supplier_party_id', 'in', partyIds).orderBy('title').execute(),
  };
  const id = d?.id ?? 0;
  const legs = await q.selectFrom('deal_legs as l').innerJoin('parties as f', 'f.id', 'l.from_party_id').innerJoin('parties as t', 't.id', 'l.to_party_id').leftJoin('assets as a', 'a.id', 'l.asset_id')
    .selectAll('l').select(['f.name as from_name', 't.name as to_name', 'a.title as asset_title']).where('l.deal_id', '=', id).orderBy('l.id').execute();
  return {
    ...base,
    deal: d ? { id: d.id, kind: d.kind, status: d.status, valuationMethod: d.valuation_method, indexName: d.index_name, indexBase: d.index_base } : null,
    legs: legs.map((l) => ({
      id: l.id, fromPartyId: l.from_party_id, fromName: l.from_name, toPartyId: l.to_party_id, toName: l.to_name, kind: l.kind as LegKind, title: l.title, offeringId: l.offering_id,
      assetId: l.asset_id, assetTitle: l.asset_title, shareBp: l.share_bp, quantityX100: l.quantity_x100 ?? null, areaM2x100: l.area_m2_x100, quantity: l.quantity, unit: l.unit, valueRials: l.value_rials, dueDay: l.due_day, condition: l.condition_text, autoBalance: !!l.auto_balance,
      currency: l.currency, amountMinor: l.amount_minor, rateRials: l.rate_rials, settleRateRials: l.settle_rate_rials,
    })),
    balance: await dealBalance(deps, id),
    limitWarnings: d ? await limitBreaches(deps, id) : [],
    valuations: await q.selectFrom('valuations as v').innerJoin('users as u', 'u.id', 'v.appraiser_user_id')
      .select(['v.id', 'v.subject_type as subjectType', 'v.subject_id as subjectId', 'v.value_rials as valueRials', 'v.note', 'v.day', 'u.display_name as appraiser'])
      .where((eb) => eb.or([
        eb.and([eb('v.subject_type', '=', 'leg'), eb('v.subject_id', 'in', eb.selectFrom('deal_legs').select('id').where('deal_id', '=', id))]),
        eb.and([eb('v.subject_type', '=', 'asset'), eb('v.subject_id', 'in', eb.selectFrom('deal_legs').select('asset_id').where('deal_id', '=', id).where('asset_id', 'is not', null).$narrowType<{ asset_id: number }>())]),
      ])).orderBy('v.id', 'desc').execute(),
    decisions: await q.selectFrom('committee_decisions as cd').innerJoin('users as u', 'u.id', 'cd.decided_by')
      .select(['cd.decision', 'cd.conditions', 'cd.at', 'u.display_name as decidedBy']).where('cd.deal_id', '=', id).orderBy('cd.id', 'desc').execute(),
    guarantees: await q.selectFrom('guarantees as g').innerJoin('parties as p', 'p.id', 'g.party_id')
      .select(['g.id', 'g.party_id as partyId', 'p.name as partyName', 'g.kind', 'g.amount_rials as amountRials', 'g.due_day as dueDay', 'g.reference', 'g.status']).where('g.deal_id', '=', id).orderBy('g.id').execute(),
    shares: await q.selectFrom('asset_shares as s').innerJoin('assets as a', 'a.id', 's.asset_id').innerJoin('parties as p', 'p.id', 's.party_id')
      .select(['s.id', 's.asset_id as assetId', 'a.title as assetTitle', 's.party_id as partyId', 'p.name as partyName', 's.share_bp as shareBp', 's.released_bp as releasedBp', 's.status'])
      .where('s.deal_id', '=', id).orderBy('s.id').execute(),
    ledger: d ? await dealBalances(deps, id) : [],
  };
}

// ---- gates and stage hooks -------------------------------------------------------------------------------

/** The terms gate: a deal with legs that balances. */
registerGate('terms', async (deps, c) => {
  const d = await dealOfCase(deps, c.id);
  if (!d) return 'هنوز ساختار معامله ساخته نشده است.';
  const b = await dealBalance(deps, d.id);
  if (!b.parties.length) return 'هنوز قلمی برای معامله تعریف نشده است.';
  if (!b.balanced) {
    const owe = b.parties.filter((p) => p.netRials > 0).map((p) => `«${p.name}»`).join(' و ');
    return `معامله تراز نیست: ${owe} بیشتر می‌گیرد تا می‌دهد؛ فرق را با نقد یا متراژ پوشش دهید.`;
  }
  if (d.status === 'draft') return 'مبلغ و مفاد هنوز تأیید نشده است.';
  return null;
});

registerGate('approval', async (deps, c) => {
  const d = await dealOfCase(deps, c.id);
  if (!d) return 'معامله‌ای برای تأیید نیست.';
  if (d.status === 'draft') return d.kind === 'purchase' ? 'خرید هنوز تأیید نشده است (مدیر بازرگانی، یا کمیته بالای سقف).' : 'کمیته هنوز معامله را تأیید نکرده است.';
  return null;
});

registerGate('contract', async (deps, c) => {
  const ids = await dealIdsForCase(deps, c);
  if (!ids.length) return 'معامله‌ای برای قرارداد نیست.';
  const reasons: string[] = [];
  for (const id of ids) {
    const d = await getDeal(deps, id);
    const signed = await deps.db.q.selectFrom('contracts').select('id').where('deal_id', '=', id).where('status', 'in', ['signed', 'registered']).executeTakeFirst();
    if (!signed) reasons.push('قرارداد هنوز امضا نشده است.');
    if (!(await allSharesLocked(deps, id))) reasons.push('سهم دارایی هنوز قفل نشده است.');
    const held = await deps.db.q.selectFrom('guarantees').select('id').where('deal_id', '=', id).where('status', '=', 'held').executeTakeFirst();
    if (d.kind !== 'purchase' && !held) reasons.push('هیچ ضمانتی برای این معامله دریافت نشده است.');
  }
  return reasons.length ? [...new Set(reasons)].join(' ') : null;
});

onEnterStage('settlement', async (deps, _actor, c) => {
  for (const id of await dealIdsForCase(deps, c)) {
    await deps.db.q.updateTable('deals').set({ status: 'delivered' }).where('id', '=', id).where('status', 'in', ['contracted', 'executing']).execute();
  }
});
onEnterStage(CLOSED, async (deps, _actor, c) => {
  for (const id of await dealIdsForCase(deps, c)) {
    await deps.db.q.updateTable('deals').set({ status: 'settled' }).where('id', '=', id).where('status', '<>', 'cancelled').execute();
  }
});

/** The settlement gate: every party's ledger balance on the deal is zero (nothing owed, no retention or suspense left). */
registerGate('settlement', async (deps, c) => {
  for (const id of await dealIdsForCase(deps, c)) {
    const open = await dealBalances(deps, id);
    if (open.length) return 'دفتر کل این معامله هنوز صفر نشده است (طلب، حسن انجام کار یا مبلغ معلق باقی است).';
  }
  return null;
});
