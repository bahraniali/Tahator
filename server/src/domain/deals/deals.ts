/**
 * Deals: the structure of a barter or purchase — its legs (goods, services, cash, a share of an asset), their balance,
 * valuations, the risk committee's decision, guarantees and the locking of assets.
 *
 * Rules: a leg moves value from one case party to another; a deal is balanced when every party gives exactly what it gets;
 * an automatic cash «difference» leg closes the gap; a package offering becomes one leg per goods line and per service line,
 * because they are delivered and approved separately; a share of an asset is committed inside one write-locked transaction,
 * so the same unit is never promised twice; only a draft deal changes; the committee approves a balanced deal and must write
 * a reason when a party is above its limit; for a fractional case the mother case's gates look at all its children's deals.
 * Never: edits an approved deal's legs (a change goes back to structuring); commits more than 100 % of an asset.
 */
import { audit, requirePerm, nowIso, today, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure, NotFound } from '../../lib/errors.ts';
import { autoDone, assertCaseVisible, caseEvent, endCase, getCaseRow, sendBack, onEnterStage, registerGate, CLOSED, type CaseRow } from '../board/cases.ts';
import { commitShare, freeShareBp } from '../projects/projects.ts';
import { platformPartyId } from '../parties/parties.ts';
import { limitBreaches } from '../qualification/qualification.ts';
import { dealBalances } from '../ledger/ledger.ts';
import { isValidRials, FULL_SHARE_BP } from '../../../../shared/money.ts';
import { filterAsync, mapAsync, everyAsync } from "../../lib/async.ts";

export type LegKind = 'goods' | 'service' | 'cash' | 'asset_share' | 'credit';
export type DealKind = 'barter' | 'purchase' | 'buy_share' | 'guarantee' | 'full_intermediary';
export type ValuationMethod = 'fixed' | 'indexed' | 'area';

export interface DealRow { id: number; org_id: number; case_id: number; kind: DealKind; valuation_method: ValuationMethod; index_name: string | null; index_base: number | null; status: string; linked_deal_id: number | null; created_at: string }
export interface LegRow { id: number; deal_id: number; from_party_id: number; to_party_id: number; kind: LegKind; title: string; offering_id: number | null; asset_id: number | null; share_bp: number | null; quantity: number | null; unit: string | null; area_m2_x100: number | null; value_rials: number; due_day: string | null; condition_text: string | null; auto_balance: number }

export async function getDeal(deps: Deps, orgId: number, dealId: number): Promise<DealRow> {
  const d = await deps.db.get<DealRow>('SELECT * FROM deals WHERE id = ? AND org_id = ?', dealId, orgId);
  if (!d) throw new NotFound('معامله پیدا نشد.');
  return d;
}

export async function dealOfCase(deps: Deps, orgId: number, caseId: number): Promise<DealRow | undefined> {
  return await deps.db.get<DealRow>("SELECT * FROM deals WHERE org_id = ? AND case_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT 1", orgId, caseId);
}

export async function legsOf(deps: Deps, dealId: number): Promise<LegRow[]> {
  return await deps.db.all<LegRow>('SELECT * FROM deal_legs WHERE deal_id = ? ORDER BY id', dealId);
}

/** True when a case is the mother of a fractional barter (one asset shared by several suppliers in child cases). */
export function isFractionalParent(c: CaseRow): boolean {
  return c.barter_type === 'fractional' && c.parent_case_id == null;
}

/** The deals a case's gates look at: its own deal, or all its children's deals for a fractional mother case. */
export async function dealIdsForCase(deps: Deps, c: CaseRow): Promise<number[]> {
  if (isFractionalParent(c)) {
    return (await deps.db.all<{ id: number }>("SELECT d.id FROM deals d JOIN cases ch ON ch.id = d.case_id WHERE ch.parent_case_id = ? AND ch.status <> 'rejected' AND ch.status <> 'cancelled' AND d.status <> 'cancelled'", c.id)).map((r) => r.id);
  }
  const d = await dealOfCase(deps, c.org_id, c.id);
  return d ? [d.id] : [];
}

function assertDraft(d: DealRow): void {
  ensure(d.status === 'draft', 'این معامله تأیید شده و دیگر تغییر نمی‌کند؛ برای تغییر، پرونده را به ساختاردهی برگردانید.', 'form');
}

async function assertCaseParty(deps: Deps, caseId: number, partyId: number, field: string): Promise<void> {
  if (!(await deps.db.get('SELECT 1 FROM case_parties WHERE case_id = ? AND party_id = ?', caseId, partyId))) throw new DomainError('این طرف در پرونده نیست؛ اول آن را به پرونده اضافه کنید.', field);
}

/** Starts the deal of a case (one live deal per case). */
export async function createDeal(deps: Deps, actor: Actor, caseId: number, input: { valuationMethod?: ValuationMethod; indexName?: string; indexBase?: number } = {}): Promise<number> {
  requirePerm(actor, 'deals.write');
  return await deps.db.tx(async () => {
      const c = await getCaseRow(deps, actor.orgId, caseId);
      ensure(c.status === 'active', 'این پرونده بسته است.', 'form');
      ensure(!isFractionalParent(c), 'در تهاتر چندطرفه، هر تأمین‌کننده معامله خودش را در زیرپرونده دارد.', 'form');
      ensure(!(await dealOfCase(deps, actor.orgId, caseId)), 'این پرونده معامله دارد.', 'form');
      const method = input.valuationMethod ?? 'fixed';
      ensure(['fixed', 'indexed', 'area'].includes(method), 'روش ارزش‌گذاری را انتخاب کنید.', 'valuationMethod');
      if (method === 'indexed') ensure(input.indexName?.trim(), 'نام شاخص تعدیل را بنویسید.', 'indexName');
      const kind: DealKind = c.kind === 'purchase' ? 'purchase' : c.kind === 'intermediary' ? 'full_intermediary' : 'barter';
      const id = (await deps.db.run('INSERT INTO deals (org_id, case_id, kind, valuation_method, index_name, index_base, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            actor.orgId, caseId, kind, method, input.indexName?.trim() ?? null, input.indexBase ?? null, nowIso(deps))).id;
      await caseEvent(deps, actor, caseId, 'deal', 'ساختار معامله شروع شد.');
      return id;
    });
}

export interface LegInput { fromPartyId: number; toPartyId: number; kind?: LegKind; title?: string; offeringId?: number; assetId?: number; shareBp?: number; quantity?: number; unit?: string; areaM2?: number; valueRials?: number; dueDay?: string; condition?: string }

/** Adds a leg (or, for a package offering, one leg per line). Returns the new leg ids. */
export async function addLeg(deps: Deps, actor: Actor, dealId: number, input: LegInput): Promise<number[]> {
  requirePerm(actor, 'deals.write');
  return await deps.db.tx(async () => {
      const d = await getDeal(deps, actor.orgId, dealId);
      assertDraft(d);
      const c = await getCaseRow(deps, actor.orgId, d.case_id);
      ensure(input.fromPartyId !== input.toPartyId, 'دهنده و گیرنده نمی‌توانند یکی باشند.', 'toPartyId');
      const platform = await platformPartyId(deps, actor.orgId);
      for (const [pid, field] of [[input.fromPartyId, 'fromPartyId'], [input.toPartyId, 'toPartyId']] as const) {
        if (pid !== platform || d.kind !== 'full_intermediary') await assertCaseParty(deps, c.id, pid, field);
      }
      if (input.dueDay !== undefined) ensure(/^\d{4}-\d{2}-\d{2}$/.test(input.dueDay), 'تاریخ سررسید را به شکل ۲۰۲۷-۰۳-۲۰ بنویسید.', 'dueDay');
      const insert = async (kind: LegKind, title: string, valueRials: number, extra: Partial<LegRow> = {}) => (await deps.db.run(
            `INSERT INTO deal_legs (org_id, deal_id, from_party_id, to_party_id, kind, title, offering_id, asset_id, share_bp, quantity, unit, area_m2_x100, value_rials, due_day, condition_text, auto_balance, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            actor.orgId, dealId, input.fromPartyId, input.toPartyId, kind, title, extra.offering_id ?? null, extra.asset_id ?? null, extra.share_bp ?? null,
            input.quantity ?? null, input.unit ?? null, extra.area_m2_x100 ?? null, valueRials, input.dueDay ?? null, input.condition?.trim() || null, extra.auto_balance ?? 0, nowIso(deps),
          )).id;

      if (input.offeringId) {
        const o = await deps.db.get<{ id: number; supplier_party_id: number; kind: string; title: string; barter_price_rials: number | null; cash_price_rials: number | null }>('SELECT * FROM offerings WHERE id = ? AND org_id = ?', input.offeringId, actor.orgId);
        if (!o) throw new NotFound('کالا یا خدمت پیدا نشد.');
        ensure(o.supplier_party_id === input.fromPartyId, 'این کالا یا خدمت مال طرف دهنده نیست.', 'offeringId');
        if (o.kind === 'package') {
          const lines = await deps.db.all<{ line_kind: 'goods' | 'service'; title: string; price_rials: number }>('SELECT line_kind, title, price_rials FROM offering_lines WHERE offering_id = ? ORDER BY id', o.id);
          const ids = (await mapAsync(lines, async (l) => await insert(l.line_kind, `${o.title} — ${l.title}`, l.price_rials * (input.quantity ?? 1), { offering_id: o.id })));
          await caseEvent(deps, actor, c.id, 'deal', `بسته «${o.title}» به ${ids.length.toLocaleString('fa-IR')} قلم کالا و خدمت تبدیل شد.`);
          return ids;
        }
        const value = input.valueRials ?? (o.barter_price_rials ?? o.cash_price_rials ?? 0) * (input.quantity ?? 1);
        ensure(isValidRials(value) && value > 0, 'ارزش قلم را وارد کنید.', 'valueRials');
        return [await insert(o.kind as LegKind, input.title?.trim() || o.title, value, { offering_id: o.id })];
      }

      const kind = input.kind;
      ensure(kind && ['goods', 'service', 'cash', 'asset_share', 'credit'].includes(kind), 'نوع قلم را انتخاب کنید.', 'kind');
      const value = input.valueRials ?? 0;
      ensure(isValidRials(value) && value > 0, 'ارزش قلم را وارد کنید.', 'valueRials');
      if (kind === 'asset_share') {
        ensure(input.assetId, 'دارایی را انتخاب کنید.', 'assetId');
        const a = await deps.db.get<{ owner_party_id: number; title: string; status: string }>('SELECT owner_party_id, title, status FROM assets WHERE id = ? AND org_id = ?', input.assetId!, actor.orgId);
        if (!a) throw new NotFound('دارایی پیدا نشد.');
        ensure(a.owner_party_id === input.fromPartyId, 'این دارایی مال طرف دهنده نیست.', 'assetId');
        const bp = input.shareBp ?? FULL_SHARE_BP;
        ensure(Number.isInteger(bp) && bp > 0 && bp <= FULL_SHARE_BP, 'سهم باید بین ۰ و ۱۰۰ درصد باشد.', 'shareBp');
        const inDeal = (await deps.db.get<{ s: number }>('SELECT COALESCE(SUM(share_bp), 0) s FROM deal_legs WHERE deal_id = ? AND asset_id = ?', dealId, input.assetId!))!.s;
        const free = (await freeShareBp(deps, input.assetId!)) - inDeal;
        ensure(bp <= free, free <= 0 ? 'این دارایی کامل واگذار شده یا در همین معامله آمده است.' : `فقط ${(free / 100).toLocaleString('fa-IR')} درصد از این دارایی آزاد است.`, 'shareBp');
        if (d.valuation_method === 'area') ensure(input.areaM2 && input.areaM2 > 0, 'در روش متراژ ثابت، متراژ سهم را بنویسید.', 'areaM2');
        return [await insert('asset_share', input.title?.trim() || `${(bp / 100).toLocaleString('fa-IR')}٪ از ${a.title}`, value, { asset_id: input.assetId!, share_bp: bp, area_m2_x100: input.areaM2 ? Math.round(input.areaM2 * 100) : null })];
      }
      ensure(input.title?.trim(), 'عنوان قلم را بنویسید.', 'title');
      return [await insert(kind!, input.title!.trim(), value)];
    });
}

/** Removes a leg from a draft deal. */
export async function removeLeg(deps: Deps, actor: Actor, legId: number): Promise<void> {
  requirePerm(actor, 'deals.write');
  await deps.db.tx(async () => {
        const l = await deps.db.get<{ deal_id: number }>('SELECT deal_id FROM deal_legs WHERE id = ? AND org_id = ?', legId, actor.orgId);
        if (!l) throw new NotFound('قلم پیدا نشد.');
        assertDraft(await getDeal(deps, actor.orgId, l.deal_id));
        await deps.db.run('DELETE FROM deal_legs WHERE id = ?', legId);
      });
}

/** What each party gives and gets in a deal; balanced when every net is zero. */
export async function dealBalance(deps: Deps, dealId: number) {
  const parties = new Map<number, { partyId: number; name: string; givesRials: number; getsRials: number; netRials: number }>();
  for (const l of (await deps.db.all<LegRow & { from_name: string; to_name: string }>('SELECT l.*, f.name from_name, t.name to_name FROM deal_legs l JOIN parties f ON f.id = l.from_party_id JOIN parties t ON t.id = l.to_party_id WHERE l.deal_id = ?', dealId))) {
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
  return await deps.db.tx(async () => {
      const d = await getDeal(deps, actor.orgId, dealId);
      assertDraft(d);
      await deps.db.run('DELETE FROM deal_legs WHERE deal_id = ? AND auto_balance = 1', dealId);
      const b = await dealBalance(deps, dealId);
      ensure(b.parties.length >= 2, 'اول اقلام دو طرف را تعریف کنید.', 'form');
      const payers = b.parties.filter((p) => p.netRials > 0).map((p) => ({ ...p })).sort((x, y) => y.netRials - x.netRials);
      const payees = b.parties.filter((p) => p.netRials < 0).map((p) => ({ ...p, netRials: -p.netRials })).sort((x, y) => y.netRials - x.netRials);
      let added = 0;
      while (payers.length && payees.length) {
        const p = payers[0]!;
        const q = payees[0]!;
        const amount = Math.min(p.netRials, q.netRials);
        await deps.db.run(
                  "INSERT INTO deal_legs (org_id, deal_id, from_party_id, to_party_id, kind, title, value_rials, auto_balance, created_at) VALUES (?, ?, ?, ?, 'cash', ?, ?, 1, ?)",
                  actor.orgId, dealId, p.partyId, q.partyId, `مابه‌التفاوت نقدی ${p.name} به ${q.name}`, amount, nowIso(deps),
                );
        added++;
        p.netRials -= amount;
        q.netRials -= amount;
        if (p.netRials === 0) payers.shift();
        if (q.netRials === 0) payees.shift();
      }
      await autoDone(deps, actor, d.case_id, 'structuring', 'balance');
      await caseEvent(deps, actor, d.case_id, 'deal', added ? `معامله با ${added.toLocaleString('fa-IR')} قلم مابه‌التفاوت نقدی تراز شد.` : 'معامله از قبل تراز بود.');
      return added;
    });
}

/** Records an appraiser's valuation; a valuation of a leg in a draft deal sets the leg's value. */
export async function recordValuation(deps: Deps, actor: Actor, dealId: number, input: { subjectType: 'asset' | 'leg'; subjectId: number; valueRials: number; note?: string }): Promise<number> {
  requirePerm(actor, 'valuation.write');
  ensure(isValidRials(input.valueRials) && input.valueRials > 0, 'ارزش را درست وارد کنید.', 'valueRials');
  return await deps.db.tx(async () => {
      const d = await getDeal(deps, actor.orgId, dealId);
      if (input.subjectType === 'leg') {
        const l = await deps.db.get<{ id: number }>('SELECT id FROM deal_legs WHERE id = ? AND deal_id = ?', input.subjectId, dealId);
        if (!l) throw new NotFound('قلم پیدا نشد.');
        assertDraft(d);
        await deps.db.run('UPDATE deal_legs SET value_rials = ? WHERE id = ?', input.valueRials, input.subjectId);
      } else {
        if (!(await deps.db.get('SELECT 1 FROM assets WHERE id = ? AND org_id = ?', input.subjectId, actor.orgId))) throw new NotFound('دارایی پیدا نشد.');
      }
      const id = (await deps.db.run(
            'INSERT INTO valuations (org_id, subject_type, subject_id, method, value_rials, index_name, index_base, note, appraiser_user_id, day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            actor.orgId, input.subjectType, input.subjectId, d.valuation_method, input.valueRials, d.index_name, d.index_base, input.note?.trim() || null, actor.userId, today(deps), nowIso(deps),
          )).id;
      await autoDone(deps, actor, d.case_id, 'structuring', 'valuation');
      await audit(deps, actor, 'valuation.record', input.subjectType, input.subjectId, { valueRials: input.valueRials });
      return id;
    });
}

/** The risk committee's decision on a deal at the committee stage. */
export async function committeeDecide(deps: Deps, actor: Actor, dealId: number, input: { decision: 'approve' | 'revise' | 'reject'; conditions?: string }): Promise<void> {
  requirePerm(actor, 'committee.decide');
  ensure(['approve', 'revise', 'reject'].includes(input.decision), 'تصمیم را انتخاب کنید.', 'decision');
  await deps.db.tx(async () => {
        const d = await getDeal(deps, actor.orgId, dealId);
        const c = await getCaseRow(deps, actor.orgId, d.case_id);
        ensure(c.status === 'active' && c.stage_key === 'committee', 'پرونده در مرحله کمیته ریسک نیست.', 'decision');
        assertDraft(d);
        const conditions = input.conditions?.trim() || null;
        if (input.decision === 'approve') {
          ensure((await dealBalance(deps, dealId)).balanced, 'معامله تراز نیست و تأیید نمی‌شود.', 'decision');
          const breaches = await limitBreaches(deps, actor.orgId, dealId);
          if (breaches.length) ensure(conditions, `${breaches.join(' ')} برای تأیید، دلیل و شرط کمیته را بنویسید.`, 'conditions');
        } else ensure(conditions, input.decision === 'revise' ? 'بنویسید چه چیزی باید اصلاح شود.' : 'دلیل رد را بنویسید.', 'conditions');
        await deps.db.run('INSERT INTO committee_decisions (org_id, case_id, deal_id, decision, conditions, decided_by, at) VALUES (?, ?, ?, ?, ?, ?, ?)', actor.orgId, c.id, dealId, input.decision, conditions, actor.userId, nowIso(deps));
        await audit(deps, actor, `committee.${input.decision}`, 'deal', dealId);
        if (input.decision === 'approve') {
          await deps.db.run("UPDATE deals SET status = 'approved' WHERE id = ?", dealId);
          await autoDone(deps, actor, c.id, 'committee', 'decision');
          await caseEvent(deps, actor, c.id, 'committee', `کمیته معامله را تأیید کرد${conditions ? `؛ شرط: ${conditions}` : ''}.`);
        } else if (input.decision === 'revise') {
          await sendBack(deps, actor, c.id, 'structuring', `کمیته اصلاح خواست: ${conditions}`);
        } else {
          await endCase(deps, actor, c.id, 'rejected', `کمیته رد کرد: ${conditions}`);
        }
      });
}

/** Commits every asset share of an approved deal (inside one write-locked transaction). Returns the number newly committed. */
export async function lockAssets(deps: Deps, actor: Actor, dealId: number): Promise<number> {
  requirePerm(actor, 'deals.write');
  return await commitDealShares(deps, actor, dealId);
}

/** The locking itself, also run by contract signing inside its own transaction. */
export async function commitDealShares(deps: Deps, actor: Actor, dealId: number): Promise<number> {
  return await deps.db.tx(async () => {
      const d = await getDeal(deps, actor.orgId, dealId);
      ensure(['approved', 'contracted', 'executing'].includes(d.status), 'دارایی فقط پس از تأیید کمیته قفل می‌شود.', 'form');
      let n = 0;
      for (const l of (await legsOf(deps, dealId)).filter((x) => x.kind === 'asset_share')) {
        const exists = await deps.db.get("SELECT 1 FROM asset_shares WHERE deal_id = ? AND asset_id = ? AND party_id = ? AND status <> 'cancelled' AND status <> 'transferred'", dealId, l.asset_id!, l.to_party_id);
        if (exists) continue;
        await commitShare(deps, actor.orgId, { assetId: l.asset_id!, partyId: l.to_party_id, shareBp: l.share_bp!, dealId });
        n++;
      }
      if (n) await caseEvent(deps, actor, d.case_id, 'lock', `${n.toLocaleString('fa-IR')} سهم دارایی به نام گیرنده‌ها قفل شد.`);
      if ((await allSharesLocked(deps, dealId))) await autoDone(deps, actor, d.case_id, 'contract', 'lock');
      return n;
    });
}

async function allSharesLocked(deps: Deps, dealId: number): Promise<boolean> {
  return (await everyAsync((await legsOf(deps, dealId)).filter((x) => x.kind === 'asset_share'), async (l) =>
      !!(await deps.db.get("SELECT 1 FROM asset_shares WHERE deal_id = ? AND asset_id = ? AND party_id = ? AND status NOT IN ('cancelled', 'transferred')", dealId, l.asset_id!, l.to_party_id))));
}

export type GuaranteeKind = 'cheque' | 'promissory_note' | 'bank_guarantee' | 'power_of_attorney' | 'platform_guarantee';

/** Records a guarantee a party has handed over for a deal. */
export async function addGuarantee(deps: Deps, actor: Actor, dealId: number, input: { partyId: number; kind: GuaranteeKind; amountRials: number; dueDay?: string; reference?: string }): Promise<number> {
  requirePerm(actor, 'guarantees.write');
  ensure(['cheque', 'promissory_note', 'bank_guarantee', 'power_of_attorney'].includes(input.kind), 'نوع ضمانت را انتخاب کنید.', 'kind');
  ensure(isValidRials(input.amountRials) && input.amountRials > 0, 'مبلغ ضمانت را وارد کنید.', 'amountRials');
  return await deps.db.tx(async () => {
      const d = await getDeal(deps, actor.orgId, dealId);
      await assertCaseParty(deps, d.case_id, input.partyId, 'partyId');
      const id = (await deps.db.run('INSERT INTO guarantees (org_id, deal_id, party_id, kind, amount_rials, due_day, reference, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            actor.orgId, dealId, input.partyId, input.kind, input.amountRials, input.dueDay ?? null, input.reference?.trim() || null, nowIso(deps))).id;
      await autoDone(deps, actor, d.case_id, 'contract', 'guarantee_received');
      await audit(deps, actor, 'guarantee.add', 'deal', dealId, { kind: input.kind });
      await caseEvent(deps, actor, d.case_id, 'guarantee', 'ضمانت ثبت شد.');
      return id;
    });
}

/** Gives a guarantee back (at handover, or when a deal is cancelled without fault). */
export async function releaseGuarantee(deps: Deps, actor: Actor, guaranteeId: number): Promise<void> {
  requirePerm(actor, 'guarantees.write');
  await deps.db.tx(async () => {
        const g = await deps.db.get<{ id: number; deal_id: number; status: string }>('SELECT id, deal_id, status FROM guarantees WHERE id = ? AND org_id = ?', guaranteeId, actor.orgId);
        if (!g) throw new NotFound('ضمانت پیدا نشد.');
        ensure(g.status === 'held', 'این ضمانت قبلاً آزاد یا ضبط شده است.', 'form');
        const d = await getDeal(deps, actor.orgId, g.deal_id);
        const c = await getCaseRow(deps, actor.orgId, d.case_id);
        ensure(['handover', 'settlement'].includes(c.stage_key) || c.status !== 'active' || d.status === 'cancelled', 'ضمانت فقط پس از تحویل آزاد می‌شود.', 'form');
        await deps.db.run("UPDATE guarantees SET status = 'released' WHERE id = ?", g.id);
        await audit(deps, actor, 'guarantee.release', 'guarantee', g.id);
        if (!(await deps.db.get("SELECT 1 FROM guarantees WHERE deal_id = ? AND status = 'held'", g.deal_id))) await autoDone(deps, actor, d.case_id, 'handover', 'release_guarantees');
      });
}

/** The deal page of a case: legs with names, balance, valuations, decisions, guarantees, contracts and choices for new legs. */
export async function getDealForCase(deps: Deps, actor: Actor, caseId: number) {
  const c = await getCaseRow(deps, actor.orgId, caseId);
  await assertCaseVisible(deps, actor, c);
  const parties = await deps.db.all<{ partyId: number; name: string; side: string }>('SELECT p.id partyId, p.name, cp.side FROM case_parties cp JOIN parties p ON p.id = cp.party_id WHERE cp.case_id = ? ORDER BY cp.side', caseId);
  const partyIds = parties.map((p) => p.partyId);
  const inList = partyIds.length ? partyIds.join(',') : '0';
  const children = isFractionalParent(c)
    ? (await deps.db.all<{ caseId: number; number: string; title: string; stageKey: string; dealId: number | null; dealStatus: string | null; shareBp: number | null }>(
            `SELECT ch.id caseId, ch.number, ch.title, ch.stage_key stageKey, d.id dealId, d.status dealStatus,
        (SELECT SUM(share_bp) FROM deal_legs l WHERE l.deal_id = d.id AND l.kind = 'asset_share') shareBp
       FROM cases ch LEFT JOIN deals d ON d.case_id = ch.id AND d.status <> 'cancelled' WHERE ch.parent_case_id = ? ORDER BY ch.id`, c.id))
    : [];
  const d = await dealOfCase(deps, actor.orgId, caseId);
  const base = {
    caseId, caseKind: c.kind, stageKey: c.stage_key, fractionalParent: isFractionalParent(c), children, parties,
    assets: (await mapAsync((await deps.db.all(`SELECT a.id, a.title, a.kind, a.owner_party_id ownerPartyId, a.base_value_rials baseValueRials, a.status FROM assets a WHERE a.org_id = ? AND a.owner_party_id IN (${inList}) AND a.status <> 'transferred' ORDER BY a.id`, actor.orgId)), async (a) => ({ ...(a as object), freeBp: await freeShareBp(deps, (a as { id: number }).id) }))),
    offerings: await deps.db.all(`SELECT id, title, kind, supplier_party_id supplierPartyId, barter_price_rials barterPriceRials, cash_price_rials cashPriceRials FROM offerings WHERE org_id = ? AND active = 1 AND supplier_party_id IN (${inList}) ORDER BY title`, actor.orgId),
  };
  const id = d?.id ?? 0;
  const legs = await deps.db.all<LegRow & { from_name: string; to_name: string; asset_title: string | null }>(
      'SELECT l.*, f.name from_name, t.name to_name, a.title asset_title FROM deal_legs l JOIN parties f ON f.id = l.from_party_id JOIN parties t ON t.id = l.to_party_id LEFT JOIN assets a ON a.id = l.asset_id WHERE l.deal_id = ? ORDER BY l.id', id,
    );
  return {
    ...base,
    deal: d ? { id: d.id, kind: d.kind, status: d.status, valuationMethod: d.valuation_method, indexName: d.index_name, indexBase: d.index_base } : null,
    legs: legs.map((l) => ({
      id: l.id, fromPartyId: l.from_party_id, fromName: l.from_name, toPartyId: l.to_party_id, toName: l.to_name, kind: l.kind, title: l.title, offeringId: l.offering_id,
      assetId: l.asset_id, assetTitle: l.asset_title, shareBp: l.share_bp, areaM2x100: l.area_m2_x100, quantity: l.quantity, unit: l.unit, valueRials: l.value_rials, dueDay: l.due_day, condition: l.condition_text, autoBalance: !!l.auto_balance,
    })),
    balance: await dealBalance(deps, id),
    limitWarnings: d ? (await limitBreaches(deps, actor.orgId, id)) : [],
    valuations: await deps.db.all(`SELECT v.id, v.subject_type subjectType, v.subject_id subjectId, v.value_rials valueRials, v.note, v.day, u.display_name appraiser FROM valuations v JOIN users u ON u.id = v.appraiser_user_id
      WHERE v.org_id = ? AND ((v.subject_type = 'leg' AND v.subject_id IN (SELECT id FROM deal_legs WHERE deal_id = ?)) OR (v.subject_type = 'asset' AND v.subject_id IN (SELECT asset_id FROM deal_legs WHERE deal_id = ? AND asset_id IS NOT NULL))) ORDER BY v.id DESC`, actor.orgId, id, id),
    decisions: await deps.db.all('SELECT cd.decision, cd.conditions, cd.at, u.display_name decidedBy FROM committee_decisions cd JOIN users u ON u.id = cd.decided_by WHERE cd.deal_id = ? ORDER BY cd.id DESC', id),
    guarantees: await deps.db.all<{ id: number; partyId: number; partyName: string; kind: string; amountRials: number; dueDay: string | null; reference: string | null; status: string }>('SELECT g.id, g.party_id partyId, p.name partyName, g.kind, g.amount_rials amountRials, g.due_day dueDay, g.reference, g.status FROM guarantees g JOIN parties p ON p.id = g.party_id WHERE g.deal_id = ? ORDER BY g.id', id),
    shares: await deps.db.all<{ id: number; assetId: number; assetTitle: string; partyId: number; partyName: string; shareBp: number; releasedBp: number; status: string }>('SELECT s.id, s.asset_id assetId, a.title assetTitle, s.party_id partyId, p.name partyName, s.share_bp shareBp, s.released_bp releasedBp, s.status FROM asset_shares s JOIN assets a ON a.id = s.asset_id JOIN parties p ON p.id = s.party_id WHERE s.deal_id = ? ORDER BY s.id', id),
    ledger: d ? (await dealBalances(deps, actor.orgId, id)) : [],
  };
}

// ---- gates and stage hooks -------------------------------------------------------------------------------

registerGate('structuring', async (deps, c) => {
  if (isFractionalParent(c)) {
    const kids = await deps.db.all<{ number: string; stage_key: string; template_id: number }>("SELECT number, stage_key, template_id FROM cases WHERE parent_case_id = ? AND status = 'active'", c.id);
    if (kids.length < 2) return 'تهاتر چندطرفه دست‌کم دو زیرپرونده (هر تأمین‌کننده یکی) لازم دارد.';
    const early = kids.filter((k) => ['intake', 'screening', 'qualification'].includes(k.stage_key));
    if (early.length) return `زیرپرونده‌های ${early.map((k) => k.number).join('، ')} هنوز از اعتبارسنجی رد نشده‌اند.`;
    return null;
  }
  const d = await dealOfCase(deps, c.org_id, c.id);
  if (!d) return 'هنوز ساختار معامله ساخته نشده است.';
  const b = await dealBalance(deps, d.id);
  if (!b.parties.length) return 'هنوز قلمی برای معامله تعریف نشده است.';
  if (!b.balanced) {
    const owe = b.parties.filter((p) => p.netRials > 0).map((p) => `«${p.name}»`).join(' و ');
    return `معامله تراز نیست: ${owe} بیشتر می‌گیرد تا می‌دهد؛ «تراز با مابه‌التفاوت نقدی» را بزنید یا اقلام را اصلاح کنید.`;
  }
  return null;
});

registerGate('committee', async (deps, c) => {
  const ids = await dealIdsForCase(deps, c);
  if (!ids.length) return 'معامله‌ای برای تصمیم کمیته نیست.';
  const pending = (await filterAsync(ids, async (id) => (await getDeal(deps, c.org_id, id)).status === 'draft'));
  if (pending.length) return isFractionalParent(c) ? 'همه زیرپرونده‌ها باید تأیید کمیته را گرفته باشند.' : 'کمیته هنوز معامله را تأیید نکرده است.';
  return null;
});

registerGate('contract', async (deps, c) => {
  const ids = await dealIdsForCase(deps, c);
  if (!ids.length) return 'معامله‌ای برای قرارداد نیست.';
  const reasons: string[] = [];
  for (const id of ids) {
    const d = await getDeal(deps, c.org_id, id);
    if (!(await deps.db.get("SELECT 1 FROM contracts WHERE deal_id = ? AND status IN ('signed', 'registered')", id))) reasons.push(isFractionalParent(c) ? 'قرارداد همه زیرپرونده‌ها امضا نشده است.' : 'قرارداد هنوز امضا نشده است.');
    if (!(await allSharesLocked(deps, id))) reasons.push('سهم دارایی هنوز قفل نشده است.');
    if (d.kind !== 'purchase' && !(await deps.db.get("SELECT 1 FROM guarantees WHERE deal_id = ? AND status = 'held'", id))) reasons.push('هیچ ضمانتی برای این معامله دریافت نشده است.');
  }
  return reasons.length ? [...new Set(reasons)].join(' ') : null;
});

onEnterStage('settlement', async (deps, _actor, c) => {
  for (const id of (await dealIdsForCase(deps, c))) await deps.db.run("UPDATE deals SET status = 'delivered' WHERE id = ? AND status IN ('contracted', 'executing')", id);
});
onEnterStage(CLOSED, async (deps, _actor, c) => {
  for (const id of (await dealIdsForCase(deps, c))) await deps.db.run("UPDATE deals SET status = 'settled' WHERE id = ? AND status <> 'cancelled'", id);
});

/** The settlement gate: every party's ledger balance on the deal is zero (nothing owed, no retention or suspense left). */
registerGate('settlement', async (deps, c) => {
  for (const id of (await dealIdsForCase(deps, c))) {
    const open = await dealBalances(deps, c.org_id, id);
    if (open.length) return 'دفتر کل این معامله هنوز صفر نشده است (طلب، حسن انجام کار یا مبلغ معلق باقی است).';
  }
  return null;
});
