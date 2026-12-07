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
import { mapAsync } from "../../lib/async.ts";

interface ShareRow { id: number; org_id: number; asset_id: number; party_id: number; share_bp: number; released_bp: number; deal_id: number | null; status: string }

async function shareInfo(deps: Deps, orgId: number, shareId: number) {
  const s = await deps.db.get<ShareRow & { owner_party_id: number; project_id: number | null; planned: string | null; asset_title: string }>(
      `SELECT s.*, a.owner_party_id, a.project_id, a.title asset_title, pr.planned_delivery_day planned FROM asset_shares s JOIN assets a ON a.id = s.asset_id LEFT JOIN projects pr ON pr.id = a.project_id WHERE s.id = ? AND s.org_id = ?`, shareId, orgId);
  if (!s) throw new NotFound('سهم پیدا نشد.');
  return s;
}

/** Face value of a share: the value of the asset-share legs that gave it, in proportion to the share. */
export async function shareValue(deps: Deps, s: ShareRow): Promise<number> {
  if (!s.deal_id) return 0;
  const leg = (await deps.db.get<{ v: number; bp: number }>("SELECT COALESCE(SUM(value_rials), 0) v, COALESCE(SUM(share_bp), 0) bp FROM deal_legs WHERE deal_id = ? AND asset_id = ? AND kind = 'asset_share'", s.deal_id, s.asset_id))!;
  if (!leg.bp) return 0;
  return Number((BigInt(leg.v) * BigInt(s.share_bp)) / BigInt(leg.bp));
}

/** Suggested discount in basis points: 5 % plus 1.2 % per month to delivery plus a builder-tier add-on, between 5 % and 40 %. */
export async function suggestedDiscountBp(deps: Deps, orgId: number, builderId: number, plannedDelivery: string | null): Promise<number> {
  const months = plannedDelivery ? Math.max(0, Math.ceil(daysBetween(today(deps), plannedDelivery) / 30)) : 12;
  const tier = (await currentScore(deps, orgId, builderId))?.tier;
  const add = tier === 'A' ? 0 : tier === 'B' ? 300 : tier === 'C' ? 800 : 1500;
  return Math.min(4000, Math.max(500, 500 + months * 120 + add));
}

/** A supplier (from the portal, or staff for it) asks to turn its share into cash. */
export async function requestLiquidity(deps: Deps, actor: Actor, input: { shareId: number; method?: 'buyback' | 'transfer' | 'intermediary'; expectedRials?: number }): Promise<number> {
  return await deps.db.tx(async () => {
      const s = await shareInfo(deps, actor.orgId, input.shareId);
      if (actor.kind === 'party') {
        if (s.party_id !== actor.partyId) throw new NotFound('سهم پیدا نشد.');
      } else requirePerm(actor, 'liquidity.write');
      ensure(['provisional', 'final'].includes(s.status), s.status === 'blocked' ? 'این سهم به خاطر اختلاف قفل است.' : 'این سهم دیگر قابل واگذاری نیست.', 'shareId');
      ensure(!(await deps.db.get("SELECT 1 FROM liquidity_requests WHERE asset_share_id = ? AND status IN ('queued', 'offered')", s.id)), 'برای این سهم درخواست باز هست.', 'shareId');
      const expected = input.expectedRials ?? (await shareValue(deps, s));
      ensure(isValidRials(expected) && expected > 0, 'مبلغ مورد انتظار را وارد کنید.', 'expectedRials');
      const method = input.method ?? 'buyback';
      ensure(['buyback', 'transfer', 'intermediary'].includes(method), 'روش را انتخاب کنید.', 'method');
      const id = (await deps.db.run('INSERT INTO liquidity_requests (org_id, party_id, asset_share_id, expected_rials, method, created_at) VALUES (?, ?, ?, ?, ?, ?)', actor.orgId, s.party_id, s.id, expected, method, nowIso(deps))).id;
      await alert(deps, actor.orgId, { role: 'broker' }, 'درخواست نقدشوندگی تازه', `سهم ${(s.share_bp / 100).toLocaleString('fa-IR')}٪ از «${s.asset_title}»`, '/liquidity', `liq:${id}`);
      await audit(deps, actor, 'liquidity.request', 'asset_share', s.id);
      return id;
    });
}

interface LiqRow { id: number; org_id: number; party_id: number; asset_share_id: number; expected_rials: number; method: string; status: string; offer_rials: number | null; discount_bp: number | null; buyer_party_id: number | null; builder_consent_at: string | null }

async function getLiq(deps: Deps, orgId: number, id: number): Promise<LiqRow> {
  const r = await deps.db.get<LiqRow>('SELECT * FROM liquidity_requests WHERE id = ? AND org_id = ?', id, orgId);
  if (!r) throw new NotFound('درخواست پیدا نشد.');
  return r;
}

/** The queue in arrival order, with the suggested discount and offer for each. */
export async function listLiquidity(deps: Deps, actor: Actor) {
  requirePerm(actor, 'cases.read');
  return (await mapAsync((await deps.db.all<LiqRow & { party_name: string; asset_title: string; share_bp: number; released_bp: number; share_status: string; owner_party_id: number; owner_name: string; planned: string | null; buyer_name: string | null; case_id: number | null; created_at: string }>(
        `SELECT l.*, p.name party_name, a.title asset_title, s.share_bp, s.released_bp, s.status share_status, a.owner_party_id, o.name owner_name, pr.planned_delivery_day planned, b.name buyer_name, d.case_id
     FROM liquidity_requests l JOIN parties p ON p.id = l.party_id JOIN asset_shares s ON s.id = l.asset_share_id JOIN assets a ON a.id = s.asset_id JOIN parties o ON o.id = a.owner_party_id
     LEFT JOIN projects pr ON pr.id = a.project_id LEFT JOIN parties b ON b.id = l.buyer_party_id LEFT JOIN deals d ON d.id = s.deal_id
     WHERE l.org_id = ? ORDER BY l.status IN ('queued', 'offered') DESC, l.id`, actor.orgId,
      )), async (r) => {
      const disc = await suggestedDiscountBp(deps, actor.orgId, r.owner_party_id, r.planned);
      return {
        id: r.id, partyName: r.party_name, assetTitle: r.asset_title, shareBp: r.share_bp, releasedBp: r.released_bp, shareStatus: r.share_status, builderName: r.owner_name, caseId: r.case_id,
        expectedRials: r.expected_rials, method: r.method, status: r.status, offerRials: r.offer_rials, discountBp: r.discount_bp, buyerName: r.buyer_name, builderConsentAt: r.builder_consent_at, createdAt: r.created_at,
        suggestedDiscountBp: disc, suggestedOfferRials: r.expected_rials - applyBp(r.expected_rials, disc),
      };
    }));
}

/** Staff makes an offer (method, price, buyer for a transfer); the supplier is told. */
export async function makeOffer(deps: Deps, actor: Actor, id: number, input: { method: 'buyback' | 'transfer' | 'intermediary'; offerRials: number; buyerPartyId?: number }): Promise<void> {
  requirePerm(actor, 'liquidity.write');
  ensure(['buyback', 'transfer', 'intermediary'].includes(input.method), 'روش را انتخاب کنید.', 'method');
  ensure(isValidRials(input.offerRials) && input.offerRials > 0, 'مبلغ پیشنهاد را وارد کنید.', 'offerRials');
  await deps.db.tx(async () => {
        const r = await getLiq(deps, actor.orgId, id);
        ensure(r.status === 'queued' || r.status === 'offered', 'این درخواست بسته است.', 'form');
        if (input.method === 'transfer') ensure(input.buyerPartyId, 'خریدار را انتخاب کنید.', 'buyerPartyId');
        const discount = r.expected_rials > input.offerRials ? Math.round(((r.expected_rials - input.offerRials) * 10000) / r.expected_rials) : 0;
        await deps.db.run("UPDATE liquidity_requests SET status = 'offered', method = ?, offer_rials = ?, discount_bp = ?, buyer_party_id = ? WHERE id = ?", input.method, input.offerRials, discount, input.buyerPartyId ?? null, id);
        await alert(deps, actor.orgId, { partyId: r.party_id }, 'پیشنهاد نقدشوندگی', `مبلغ پیشنهادی ${(input.offerRials / 10).toLocaleString('fa-IR')} تومان`, '/portal', `liq-offer:${id}:${input.offerRials}`);
      });
}

/** Moves a share's remaining transfer obligation and the share row to a new holder, keeping the old row as «transferred». */
async function assignShare(deps: Deps, actor: Actor, s: ShareRow, to: number, value: number): Promise<number> {
  const newId = (await deps.db.run('INSERT INTO asset_shares (org_id, asset_id, party_id, share_bp, released_bp, deal_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      s.org_id, s.asset_id, to, s.share_bp, s.released_bp, s.deal_id, s.status, nowIso(deps))).id;
  await deps.db.run("UPDATE asset_shares SET status = 'transferred' WHERE id = ?", s.id);
  if (s.deal_id && s.status === 'provisional') {
    await deps.db.run("UPDATE obligations SET beneficiary_party_id = ? WHERE deal_id = ? AND beneficiary_party_id = ? AND kind = 'transfer' AND state <> 'accepted'", to, s.deal_id, s.party_id);
    const d = (await deps.db.get<{ case_id: number }>('SELECT case_id FROM deals WHERE id = ?', s.deal_id))!;
    if (!(await deps.db.get('SELECT 1 FROM case_parties WHERE case_id = ? AND party_id = ?', d.case_id, to))) await joinCase(deps, actor, d.case_id, to, to === (await platformPartyId(deps, s.org_id)) ? 'platform' : 'buyer');
    await postJournal(deps, actor, { orgId: s.org_id, dealId: s.deal_id, kind: 'assignment', memo: 'واگذاری طلب سهم به دارنده تازه', ref: `assign:${s.id}`,
            lines: [{ account: `party:${s.party_id}`, amount: -value }, { account: `party:${to}`, amount: value }] });
  }
  return newId;
}

/** Executes an offered request: buyback by the builder, transfer to a buyer, or purchase by the platform. */
export async function executeLiquidity(deps: Deps, actor: Actor, id: number, method: 'buyback' | 'transfer' | 'intermediary', opts: { builderConsent?: boolean } = {}): Promise<number | null> {
  requirePerm(actor, 'liquidity.write');
  return await deps.db.tx(async () => {
      const r = await getLiq(deps, actor.orgId, id);
      ensure(r.status === 'offered', 'اول پیشنهاد بدهید.', 'form');
      ensure(r.method === method, 'روش اجرا با پیشنهاد نمی‌خواند.', 'method');
      const s = await shareInfo(deps, actor.orgId, r.asset_share_id);
      ensure(['provisional', 'final'].includes(s.status), 'این سهم دیگر قابل واگذاری نیست.', 'form');
      const offer = r.offer_rials!;
      const face = (await shareValue(deps, s)) || r.expected_rials;
      let positionId: number | null = null;
      if (method === 'buyback') {
        ensure(s.status === 'provisional' && s.deal_id, 'بازخرید فقط برای سهمی است که هنوز منتقل نشده.', 'form');
        const transfers = await deps.db.all<{ id: number; value_rials: number }>("SELECT id, value_rials FROM obligations WHERE deal_id = ? AND beneficiary_party_id = ? AND kind = 'transfer' AND state <> 'accepted'", s.deal_id!, s.party_id);
        ensure(transfers.length > 0, 'انتقالی برای بازخرید باقی نمانده است.', 'form');
        const owed = transfers.reduce((x, t) => x + t.value_rials, 0);
        ensure(offer <= owed, 'مبلغ بازخرید از ارزش سهم بیشتر است.', 'offerRials');
        await deps.db.run(`UPDATE obligations SET kind = 'payment', approver_role = 'finance', evidence_hint = 'رسید واریز', title = 'بازخرید سهم توسط سازنده', value_rials = 0 WHERE id IN (${transfers.map((t) => t.id).join(',')})`);
        await deps.db.run('UPDATE obligations SET value_rials = ? WHERE id = ?', offer, transfers[0]!.id);
        if (owed > offer) {
          await postJournal(deps, actor, { orgId: actor.orgId, dealId: s.deal_id, kind: 'discount', memo: 'تخفیف بازخرید سهم', ref: `buyback:${r.id}`,
                      lines: [{ account: `party:${s.party_id}`, amount: -(owed - offer) }, { account: `party:${s.owner_party_id}`, amount: owed - offer }] });
        }
        await deps.db.run("UPDATE asset_shares SET status = 'cancelled' WHERE id = ?", s.id);
        if (!(await deps.db.get("SELECT 1 FROM asset_shares WHERE asset_id = ? AND status IN ('provisional', 'final', 'blocked')", s.asset_id))) await deps.db.run("UPDATE assets SET status = 'free' WHERE id = ?", s.asset_id);
      } else if (method === 'transfer') {
        ensure(opts.builderConsent, 'انتقال بدون رضایت کتبی سازنده انجام نمی‌شود؛ رضایت را ثبت کنید.', 'builderConsent');
        await deps.db.run('UPDATE liquidity_requests SET builder_consent_at = ? WHERE id = ?', nowIso(deps), r.id);
        await assignShare(deps, actor, s, r.buyer_party_id!, face);
      } else {
        const platform = await platformPartyId(deps, actor.orgId);
        const newShare = await assignShare(deps, actor, s, platform, face);
        positionId = (await openPosition(deps, actor, { kind: 'buy_share', dealId: s.deal_id, builderId: s.owner_party_id, projectId: s.project_id, supplierId: s.party_id, assetShareId: newShare, exposureRials: offer }));
        await payFromPool(deps, actor, actor.orgId, positionId, offer, `خرید سهم ${(s.share_bp / 100).toLocaleString('fa-IR')}٪ از «${s.asset_title}»`, `buy-share:${r.id}`);
      }
      await deps.db.run("UPDATE liquidity_requests SET status = 'done', done_at = ? WHERE id = ?", nowIso(deps), r.id);
      if (s.deal_id) {
        const d = (await deps.db.get<{ case_id: number }>('SELECT case_id FROM deals WHERE id = ?', s.deal_id))!;
        await caseEvent(deps, actor, d.case_id, 'liquidity', method === 'buyback' ? 'سازنده سهم تأمین‌کننده را بازخرید کرد.' : method === 'transfer' ? 'سهم تأمین‌کننده با رضایت سازنده به خریدار منتقل شد.' : 'مجموعه سهم تأمین‌کننده را خرید.');
      }
      await alert(deps, actor.orgId, { partyId: r.party_id }, 'نقدشوندگی انجام شد', `سهم شما واگذار شد؛ مبلغ ${(offer / 10).toLocaleString('fa-IR')} تومان`, '/portal', `liq-done:${r.id}`);
      await audit(deps, actor, `liquidity.${method}`, 'liquidity_request', r.id, { offer });
      return positionId;
    });
}

/** Shape 3: the platform becomes the counterparty of both sides in one balanced deal, paying the supplier in cash from the pool. */
export async function startFullIntermediary(deps: Deps, actor: Actor, caseId: number, input: { supplierPartyId: number; builderPartyId: number; title: string; valueRials: number; assetId: number; shareBp: number; dueDay?: string }): Promise<number> {
  requirePerm(actor, 'investors.write');
  ensure(input.title?.trim(), 'عنوان کالا یا خدمت را بنویسید.', 'title');
  ensure(isValidRials(input.valueRials) && input.valueRials > 0, 'ارزش را وارد کنید.', 'valueRials');
  ensure(Number.isInteger(input.shareBp) && input.shareBp > 0 && input.shareBp <= FULL_SHARE_BP, 'سهم باید بین ۰ و ۱۰۰ درصد باشد.', 'shareBp');
  return await deps.db.tx(async () => {
      const c = await getCaseRow(deps, actor.orgId, caseId);
      ensure(c.status === 'active' && ['intake', 'screening', 'qualification', 'structuring'].includes(c.stage_key), 'واسط کامل فقط پیش از کمیته ریسک تعریف می‌شود.', 'form');
      ensure(!(await deps.db.get("SELECT 1 FROM deals WHERE case_id = ? AND status <> 'cancelled'", caseId)), 'این پرونده معامله دارد.', 'form');
      const asset = await deps.db.get<{ owner_party_id: number; project_id: number | null }>('SELECT owner_party_id, project_id FROM assets WHERE id = ? AND org_id = ?', input.assetId, actor.orgId);
      if (!asset) throw new NotFound('دارایی پیدا نشد.');
      ensure(asset.owner_party_id === input.builderPartyId, 'این دارایی مال سازنده نیست.', 'assetId');
      const platform = await platformPartyId(deps, actor.orgId);
      for (const [pid, side] of [[input.supplierPartyId, 'supplier'], [input.builderPartyId, 'builder'], [platform, 'platform']] as const) {
        if (!(await deps.db.get('SELECT 1 FROM case_parties WHERE case_id = ? AND party_id = ?', caseId, pid))) await joinCase(deps, actor, caseId, pid, side);
      }
      await deps.db.run("UPDATE cases SET kind = 'intermediary' WHERE id = ?", caseId);
      const now = nowIso(deps);
      const dealId = (await deps.db.run("INSERT INTO deals (org_id, case_id, kind, created_at) VALUES (?, ?, 'full_intermediary', ?)", actor.orgId, caseId, now)).id;
      const leg = async (from: number, to: number, kind: string, title: string, extra: { asset?: number; bp?: number } = {}) =>
        await deps.db.run('INSERT INTO deal_legs (org_id, deal_id, from_party_id, to_party_id, kind, title, asset_id, share_bp, value_rials, due_day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                  actor.orgId, dealId, from, to, kind, title, extra.asset ?? null, extra.bp ?? null, input.valueRials, input.dueDay ?? null, now);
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

