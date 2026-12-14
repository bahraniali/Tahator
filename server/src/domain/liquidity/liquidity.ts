/**
 * Liquidity for suppliers who hold a share of a unit (or other asset) and need cash: a visible queue, a suggested discount,
 * and three ways out — the builder buys it back, a buyer takes it over (with the builder's consent), or the platform buys it (shape 1).
 * Also: the full-intermediary deal (shape 3), where the platform stands between supplier and builder in one balanced deal.
 *
 * Rules: one open request per share; the suggested discount grows with months to delivery and a weaker builder tier;
 * a buyback turns the builder's transfer obligation into a cash payment and books the discount as an adjustment, so the deal still nets to zero;
 * a transfer assigns the supplier's claim to the buyer in the ledger and moves the share row (the old row is kept as «transferred»);
 * the platform's purchase is a transfer to the platform plus a position paid from the pool within the exposure limits.
 * Never: transfers a share without the builder's consent recorded; lets one share be sold twice.
 */
import { requireFeature } from '../system/features.ts';
import { audit, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { joinCase, caseEvent, getCaseRow } from '../board/cases.ts';
import { platformPartyId } from '../parties/parties.ts';
import { currentScore } from '../qualification/qualification.ts';
import { postJournal } from '../ledger/ledger.ts';
import { alert } from '../alerts.ts';
import { openPosition, payFromPool } from './capital.ts';
import { daysBetween } from '../../../../shared/time.ts';
import { applyBp, isValidRials, FULL_SHARE_BP } from '../../../../shared/money.ts';
import { mapAsync } from '../../lib/async.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';

interface ShareRow { id: number; asset_id: number; party_id: number; share_bp: number; quantity_x100?: number | null; released_bp: number; deal_id: number | null; status: string }

async function shareInfo(deps: Deps, shareId: number) {
  const s = await deps.db.q.selectFrom('asset_shares as s').innerJoin('assets as a', 'a.id', 's.asset_id').leftJoin('projects as pr', 'pr.id', 'a.project_id')
    .select(['s.id', 's.asset_id', 's.party_id', 's.share_bp', 's.quantity_x100', 's.released_bp', 's.deal_id', 's.status',
      'a.owner_party_id', 'a.project_id', 'a.title as asset_title', 'pr.planned_delivery_day as planned'])
    .where('s.id', '=', shareId).executeTakeFirst();
  if (!s) throw new NotFound('سهم پیدا نشد.');
  return s;
}

/** Face value of a share: the value of the asset-share legs that gave it, in proportion to the share. */
export async function shareValue(deps: Deps, s: ShareRow): Promise<number> {
  if (!s.deal_id) return 0;
  const leg = await deps.db.q.selectFrom('deal_legs')
    .select([sql<string>`CAST(COALESCE(SUM(value_rials), 0) AS CHAR)`.as('v'), sql<number>`COALESCE(SUM(share_bp), 0)`.as('bp')])
    .where('deal_id', '=', s.deal_id).where('asset_id', '=', s.asset_id).where('kind', '=', 'asset_share').executeTakeFirstOrThrow();
  if (!Number(leg.bp)) return 0;
  return Number((BigInt(leg.v) * BigInt(s.share_bp)) / BigInt(leg.bp));
}

/** Suggested discount in basis points: 5 % plus 1.2 % per month to delivery plus a builder-tier add-on, between 5 % and 40 %. */
export async function suggestedDiscountBp(deps: Deps, builderId: number, plannedDelivery: string | null): Promise<number> {
  const months = plannedDelivery ? Math.max(0, Math.ceil(daysBetween(today(deps), plannedDelivery) / 30)) : 12;
  const tier = (await currentScore(deps, builderId))?.tier;
  const add = tier === 'A' ? 0 : tier === 'B' ? 300 : tier === 'C' ? 800 : 1500;
  return Math.min(4000, Math.max(500, 500 + months * 120 + add));
}

/** A supplier (from the portal, or staff for it) asks to turn its share into cash. */
export async function requestLiquidity(deps: Deps, actor: Actor, input: { shareId: number; method?: 'buyback' | 'transfer' | 'intermediary'; expectedRials?: number }): Promise<number> {
  await requireFeature(deps, 'liquidity');
  return await deps.db.tx(async () => {
      const s = await shareInfo(deps, input.shareId);
      if (actor.kind === 'party') {
        if (s.party_id !== actor.partyId) throw new NotFound('سهم پیدا نشد.');
      } else requirePerm(actor, 'liquidity.write');
      ensure(['provisional', 'final'].includes(s.status), s.status === 'blocked' ? 'این سهم به خاطر اختلاف قفل است.' : 'این سهم دیگر قابل واگذاری نیست.', 'shareId');
      const open = await deps.db.q.selectFrom('liquidity_requests').select('id').where('asset_share_id', '=', s.id).where('status', 'in', ['queued', 'offered']).executeTakeFirst();
      ensure(!open, 'برای این سهم درخواست باز هست.', 'shareId');
      const expected = input.expectedRials ?? (await shareValue(deps, s));
      ensure(isValidRials(expected) && expected > 0, 'مبلغ مورد انتظار را وارد کنید.', 'expectedRials');
      const method = input.method ?? 'buyback';
      ensure(['buyback', 'transfer', 'intermediary'].includes(method), 'روش را انتخاب کنید.', 'method');
      const id = idOf(await deps.db.q.insertInto('liquidity_requests').values({
        party_id: s.party_id, asset_share_id: s.id, expected_rials: expected, method, created_at: nowIso(deps),
      }).executeTakeFirst());
      await alert(deps, { role: 'broker' }, 'درخواست نقدشوندگی تازه', `سهم ${(s.share_bp / 100).toLocaleString('fa-IR')}٪ از «${s.asset_title}»`, '/liquidity', `liq:${id}`);
      await audit(deps, actor, 'liquidity.request', 'asset_share', s.id);
      return id;
    });
}

interface LiqRow { id: number; party_id: number; asset_share_id: number; expected_rials: number; method: string; status: string; offer_rials: number | null; discount_bp: number | null; buyer_party_id: number | null; builder_consent_at: string | null }

const LIQ_COLUMNS = ['id', 'party_id', 'asset_share_id', 'expected_rials', 'method', 'status', 'offer_rials', 'discount_bp', 'buyer_party_id', 'builder_consent_at'] as const;

async function getLiq(deps: Deps, id: number): Promise<LiqRow> {
  const r = await deps.db.q.selectFrom('liquidity_requests').select(LIQ_COLUMNS).where('id', '=', id).executeTakeFirst();
  if (!r) throw new NotFound('درخواست پیدا نشد.');
  return r;
}

/** The queue in arrival order, with the suggested discount and offer for each. */
export async function listLiquidity(deps: Deps, actor: Actor) {
  await requireFeature(deps, 'liquidity');
  requirePerm(actor, 'cases.read');
  const rows = await deps.db.q.selectFrom('liquidity_requests as l')
    .innerJoin('parties as p', 'p.id', 'l.party_id')
    .innerJoin('asset_shares as s', 's.id', 'l.asset_share_id')
    .innerJoin('assets as a', 'a.id', 's.asset_id')
    .innerJoin('parties as o', 'o.id', 'a.owner_party_id')
    .leftJoin('projects as pr', 'pr.id', 'a.project_id')
    .leftJoin('parties as b', 'b.id', 'l.buyer_party_id')
    .leftJoin('deals as d', 'd.id', 's.deal_id')
    .select(['l.id', 'l.expected_rials', 'l.method', 'l.status', 'l.offer_rials', 'l.discount_bp', 'l.builder_consent_at', 'l.created_at',
      'p.name as party_name', 'a.title as asset_title', 's.share_bp', 's.released_bp', 's.status as share_status', 'a.owner_party_id',
      'o.name as owner_name', 'pr.planned_delivery_day as planned', 'b.name as buyer_name', 'd.case_id'])
    .orderBy(sql`l.status IN ('queued', 'offered')`, 'desc').orderBy('l.id').execute();
  return (await mapAsync(rows, async (r) => {
      const disc = await suggestedDiscountBp(deps, r.owner_party_id, r.planned);
      return {
        id: r.id, partyName: r.party_name, assetTitle: r.asset_title, shareBp: r.share_bp, releasedBp: r.released_bp, shareStatus: r.share_status, builderName: r.owner_name, caseId: r.case_id,
        expectedRials: r.expected_rials, method: r.method, status: r.status, offerRials: r.offer_rials, discountBp: r.discount_bp, buyerName: r.buyer_name, builderConsentAt: r.builder_consent_at, createdAt: r.created_at,
        suggestedDiscountBp: disc, suggestedOfferRials: r.expected_rials - applyBp(r.expected_rials, disc),
      };
    }));
}

/** Staff makes an offer (method, price, buyer for a transfer); the supplier is told. */
export async function makeOffer(deps: Deps, actor: Actor, id: number, input: { method: 'buyback' | 'transfer' | 'intermediary'; offerRials: number; buyerPartyId?: number }): Promise<void> {
  await requireFeature(deps, 'liquidity');
  requirePerm(actor, 'liquidity.write');
  ensure(['buyback', 'transfer', 'intermediary'].includes(input.method), 'روش را انتخاب کنید.', 'method');
  ensure(isValidRials(input.offerRials) && input.offerRials > 0, 'مبلغ پیشنهاد را وارد کنید.', 'offerRials');
  await deps.db.tx(async () => {
        const r = await getLiq(deps, id);
        ensure(r.status === 'queued' || r.status === 'offered', 'این درخواست بسته است.', 'form');
        if (input.method === 'transfer') ensure(input.buyerPartyId, 'خریدار را انتخاب کنید.', 'buyerPartyId');
        const discount = r.expected_rials > input.offerRials ? Math.round(((r.expected_rials - input.offerRials) * 10000) / r.expected_rials) : 0;
        await deps.db.q.updateTable('liquidity_requests')
          .set({ status: 'offered', method: input.method, offer_rials: input.offerRials, discount_bp: discount, buyer_party_id: input.buyerPartyId ?? null })
          .where('id', '=', id).execute();
        await alert(deps, { partyId: r.party_id }, 'پیشنهاد نقدشوندگی', `مبلغ پیشنهادی ${(input.offerRials / 10).toLocaleString('fa-IR')} تومان`, '/portal', `liq-offer:${id}:${input.offerRials}`);
      });
}

async function caseOfDeal(deps: Deps, dealId: number): Promise<{ case_id: number }> {
  return await deps.db.q.selectFrom('deals').select('case_id').where('id', '=', dealId).executeTakeFirstOrThrow();
}

async function inCase(deps: Deps, caseId: number, partyId: number): Promise<boolean> {
  return !!(await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', caseId).where('party_id', '=', partyId).executeTakeFirst());
}

/** Moves a share's remaining transfer obligation and the share row to a new holder, keeping the old row as «transferred». */
async function assignShare(deps: Deps, actor: Actor, s: ShareRow, to: number, value: number): Promise<number> {
  const newId = idOf(await deps.db.q.insertInto('asset_shares').values({
    asset_id: s.asset_id, party_id: to, share_bp: s.share_bp, quantity_x100: s.quantity_x100 ?? null, released_bp: s.released_bp, deal_id: s.deal_id, status: s.status, created_at: nowIso(deps),
  }).executeTakeFirst());
  await deps.db.q.updateTable('asset_shares').set({ status: 'transferred' }).where('id', '=', s.id).execute();
  if (s.deal_id && s.status === 'provisional') {
    await deps.db.q.updateTable('obligations').set({ beneficiary_party_id: to })
      .where('deal_id', '=', s.deal_id).where('beneficiary_party_id', '=', s.party_id).where('kind', '=', 'transfer').where('state', '<>', 'accepted').execute();
    const d = await caseOfDeal(deps, s.deal_id);
    if (!(await inCase(deps, d.case_id, to))) await joinCase(deps, actor, d.case_id, to, to === (await platformPartyId(deps)) ? 'platform' : 'buyer');
    await postJournal(deps, actor, { dealId: s.deal_id, kind: 'assignment', memo: 'واگذاری طلب سهم به دارنده تازه', ref: `assign:${s.id}`,
            lines: [{ account: `party:${s.party_id}`, amount: -value }, { account: `party:${to}`, amount: value }] });
  }
  return newId;
}

/** Executes an offered request: buyback by the builder, transfer to a buyer, or purchase by the platform. */
export async function executeLiquidity(deps: Deps, actor: Actor, id: number, method: 'buyback' | 'transfer' | 'intermediary', opts: { builderConsent?: boolean } = {}): Promise<number | null> {
  await requireFeature(deps, 'liquidity');
  requirePerm(actor, 'liquidity.write');
  return await deps.db.tx(async () => {
      const r = await getLiq(deps, id);
      ensure(r.status === 'offered', 'اول پیشنهاد بدهید.', 'form');
      ensure(r.method === method, 'روش اجرا با پیشنهاد نمی‌خواند.', 'method');
      const s = await shareInfo(deps, r.asset_share_id);
      ensure(['provisional', 'final'].includes(s.status), 'این سهم دیگر قابل واگذاری نیست.', 'form');
      const offer = r.offer_rials!;
      const face = (await shareValue(deps, s)) || r.expected_rials;
      let positionId: number | null = null;
      if (method === 'buyback') {
        ensure(s.status === 'provisional' && s.deal_id, 'بازخرید فقط برای سهمی است که هنوز منتقل نشده.', 'form');
        const transfers = await deps.db.q.selectFrom('obligations').select(['id', 'value_rials'])
          .where('deal_id', '=', s.deal_id!).where('beneficiary_party_id', '=', s.party_id).where('kind', '=', 'transfer').where('state', '<>', 'accepted').execute();
        ensure(transfers.length > 0, 'انتقالی برای بازخرید باقی نمانده است.', 'form');
        const owed = transfers.reduce((x, t) => x + t.value_rials, 0);
        ensure(offer <= owed, 'مبلغ بازخرید از ارزش سهم بیشتر است.', 'offerRials');
        await deps.db.q.updateTable('obligations')
          .set({ kind: 'payment', approver_role: 'finance', evidence_hint: 'رسید واریز', title: 'بازخرید سهم توسط سازنده', value_rials: 0 })
          .where('id', 'in', transfers.map((t) => t.id)).execute();
        await deps.db.q.updateTable('obligations').set({ value_rials: offer }).where('id', '=', transfers[0]!.id).execute();
        if (owed > offer) {
          await postJournal(deps, actor, { dealId: s.deal_id, kind: 'discount', memo: 'تخفیف بازخرید سهم', ref: `buyback:${r.id}`,
                      lines: [{ account: `party:${s.party_id}`, amount: -(owed - offer) }, { account: `party:${s.owner_party_id}`, amount: owed - offer }] });
        }
        await deps.db.q.updateTable('asset_shares').set({ status: 'cancelled' }).where('id', '=', s.id).execute();
        const held = await deps.db.q.selectFrom('asset_shares').select('id').where('asset_id', '=', s.asset_id).where('status', 'in', ['provisional', 'final', 'blocked']).executeTakeFirst();
        if (!held) await deps.db.q.updateTable('assets').set({ status: 'free' }).where('id', '=', s.asset_id).execute();
      } else if (method === 'transfer') {
        ensure(opts.builderConsent, 'انتقال بدون رضایت کتبی سازنده انجام نمی‌شود؛ رضایت را ثبت کنید.', 'builderConsent');
        await deps.db.q.updateTable('liquidity_requests').set({ builder_consent_at: nowIso(deps) }).where('id', '=', r.id).execute();
        await assignShare(deps, actor, s, r.buyer_party_id!, face);
      } else {
        const platform = await platformPartyId(deps);
        const newShare = await assignShare(deps, actor, s, platform, face);
        positionId = (await openPosition(deps, actor, { kind: 'buy_share', dealId: s.deal_id, builderId: s.owner_party_id, projectId: s.project_id, supplierId: s.party_id, assetShareId: newShare, exposureRials: offer }));
        await payFromPool(deps, actor, positionId, offer, `خرید سهم ${(s.share_bp / 100).toLocaleString('fa-IR')}٪ از «${s.asset_title}»`, `buy-share:${r.id}`);
      }
      await deps.db.q.updateTable('liquidity_requests').set({ status: 'done', done_at: nowIso(deps) }).where('id', '=', r.id).execute();
      if (s.deal_id) {
        const d = await caseOfDeal(deps, s.deal_id);
        await caseEvent(deps, actor, d.case_id, 'liquidity', method === 'buyback' ? 'سازنده سهم تأمین‌کننده را بازخرید کرد.' : method === 'transfer' ? 'سهم تأمین‌کننده با رضایت سازنده به خریدار منتقل شد.' : 'مجموعه سهم تأمین‌کننده را خرید.');
      }
      await alert(deps, { partyId: r.party_id }, 'نقدشوندگی انجام شد', `سهم شما واگذار شد؛ مبلغ ${(offer / 10).toLocaleString('fa-IR')} تومان`, '/portal', `liq-done:${r.id}`);
      await audit(deps, actor, `liquidity.${method}`, 'liquidity_request', r.id, { offer });
      return positionId;
    });
}

/** Shape 3: the platform becomes the counterparty of both sides in one balanced deal, paying the supplier in cash from the pool. */
export async function startFullIntermediary(deps: Deps, actor: Actor, caseId: number, input: { supplierPartyId: number; builderPartyId: number; title: string; valueRials: number; assetId: number; shareBp: number; dueDay?: string }): Promise<number> {
  await requireFeature(deps, 'liquidity');
  requirePerm(actor, 'investors.write');
  ensure(input.title?.trim(), 'عنوان کالا یا خدمت را بنویسید.', 'title');
  ensure(isValidRials(input.valueRials) && input.valueRials > 0, 'ارزش را وارد کنید.', 'valueRials');
  ensure(Number.isInteger(input.shareBp) && input.shareBp > 0 && input.shareBp <= FULL_SHARE_BP, 'سهم باید بین ۰ و ۱۰۰ درصد باشد.', 'shareBp');
  return await deps.db.tx(async () => {
      const c = await getCaseRow(deps, caseId);
      ensure(c.status === 'active' && c.stage_key === 'terms', 'واسط کامل فقط در مرحلهٔ «شرایط توافق» تعریف می‌شود.', 'form');
      const live = await deps.db.q.selectFrom('deals').select('id').where('case_id', '=', caseId).where('status', '<>', 'cancelled').executeTakeFirst();
      ensure(!live, 'این توافق معامله دارد.', 'form');
      const asset = await deps.db.q.selectFrom('assets').select(['owner_party_id', 'project_id']).where('id', '=', input.assetId).executeTakeFirst();
      if (!asset) throw new NotFound('دارایی پیدا نشد.');
      ensure(asset.owner_party_id === input.builderPartyId, 'این دارایی مال سازنده نیست.', 'assetId');
      const platform = await platformPartyId(deps);
      for (const [pid, side] of [[input.supplierPartyId, 'supplier'], [input.builderPartyId, 'builder'], [platform, 'platform']] as const) {
        if (!(await inCase(deps, caseId, pid))) await joinCase(deps, actor, caseId, pid, side);
      }
      await deps.db.q.updateTable('cases').set({ kind: 'intermediary' }).where('id', '=', caseId).execute();
      const now = nowIso(deps);
      const dealId = idOf(await deps.db.q.insertInto('deals').values({ case_id: caseId, kind: 'full_intermediary', created_at: now }).executeTakeFirst());
      const leg = async (from: number, to: number, kind: string, title: string, extra: { asset?: number; bp?: number } = {}) =>
        await deps.db.q.insertInto('deal_legs').values({
          deal_id: dealId, from_party_id: from, to_party_id: to, kind, title, asset_id: extra.asset ?? null, share_bp: extra.bp ?? null,
          value_rials: input.valueRials, due_day: input.dueDay ?? null, created_at: now,
        }).execute();
      await leg(input.supplierPartyId, platform, 'goods', `${input.title.trim()} — تحویل به مجموعه`);
      await leg(platform, input.supplierPartyId, 'cash', `پرداخت نقدی مجموعه به تأمین‌کننده`);
      await leg(platform, input.builderPartyId, 'goods', `${input.title.trim()} — تحویل به سازنده`);
      await leg(input.builderPartyId, platform, 'asset_share', `${(input.shareBp / 100).toLocaleString('fa-IR')}٪ سهم به مجموعه`, { asset: input.assetId, bp: input.shareBp });
      const pos = await openPosition(deps, actor, { kind: 'full_intermediary', dealId, builderId: input.builderPartyId, projectId: asset.project_id, supplierId: input.supplierPartyId, exposureRials: input.valueRials });
      await caseEvent(deps, actor, caseId, 'deal', 'معامله با واسط کامل (مجموعه طرف هر دو قرارداد) ساخته شد.');
      await audit(deps, actor, 'intermediary.full', 'case', caseId, { position: pos });
      return dealId;
    });
}

