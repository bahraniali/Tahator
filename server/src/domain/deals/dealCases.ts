/**
 * One request, several contracts (decisions 0034, 0036): the need cards a supplier won go into a contract («قرارداد», a deal case
 * under the request) whose deal starts with the winning quotes as legs; cards won by different suppliers picked together become
 * linked contracts, one per supplier, that are signed together; a small deal skips the committee and is approved automatically;
 * the cards are resolved when their contract is signed; a cancelled contract gives its open cards back; the request closes when nothing is left open.
 *
 * Rules: only a top-level barter request that has no deal of its own opens contracts; every card in one contract was won by its
 * supplier and is in no other contract; a linked contract leaves its contract stage only when every active contract of its group
 * is signed; the committee limit is a setting (0 = every deal goes to the committee) and a deal with a party above its own limit
 * always goes to the committee; an automatic approval is a committee decision row marked automatic.
 * Never: approves an unbalanced deal; closes a request while a card is open or a contract is active; starts one linked contract alone.
 */
import { audit, nowIso, requirePerm, type Actor, type Deps } from '../context.ts';
import { DomainError, ensure } from '../../lib/errors.ts';
import { advanceStage, autoDone, caseEvent, CLOSED, ENDED, getCaseRow, linkedContracts, onEnterStage, openCase, registerGate, registerSkipRule, type CaseRow } from '../board/cases.ts';
import { closeRequestIfDone } from '../board/requestCase.ts';
import { addLeg, dealBalance, dealIdsForCase, dealOfCase, getDeal, isFractionalParent } from './deals.ts';
import { limitBreaches } from '../qualification/qualification.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { sql } from 'kysely';
import { changed } from '../../db/db.ts';

const LIMIT_KEY = 'committee_limit_rials';

/** The deal value under which the committee is skipped (0 = never skipped). */
export async function committeeLimit(deps: Deps): Promise<number> {
  const r = await deps.db.q.selectFrom('app_settings').select('v').where('k', '=', LIMIT_KEY).executeTakeFirst();
  return Number(r?.v ?? 0) || 0;
}

/** Sets the committee limit (settings.write; audited). */
export async function setCommitteeLimit(deps: Deps, actor: Actor, rials: number): Promise<void> {
  requirePerm(actor, 'settings.write');
  ensure(isValidRials(rials) && rials >= 0, 'سقف را درست وارد کنید.', 'limitRials');
  const row = { v: String(rials), updated_at: nowIso(deps) };
  await deps.db.q.insertInto('app_settings').values({ k: LIMIT_KEY, ...row }).onDuplicateKeyUpdate(row).execute();
  await audit(deps, actor, 'settings.committee_limit', 'settings', 0, { rials });
}

/** A deal's size: the most any one party gives in it. */
async function dealSize(deps: Deps, dealId: number): Promise<number> {
  const r = await deps.db.q.selectFrom('deal_legs').select(['from_party_id', sql<string>`CAST(SUM(value_rials) AS CHAR)`.as('s')]).where('deal_id', '=', dealId).groupBy('from_party_id').execute();
  return Math.max(0, ...r.map((x) => Number(x.s)));
}

/** Whether every deal of the case may skip the committee: balanced, below the limit, nobody above its own limit. */
async function belowCommitteeLimit(deps: Deps, c: CaseRow): Promise<boolean> {
  const limit = await committeeLimit(deps);
  if (limit <= 0) return false;
  const ids = await dealIdsForCase(deps, c);
  if (!ids.length) return false;
  for (const id of ids) {
    if ((await getDeal(deps, id)).status !== 'draft') continue;
    if (!(await dealBalance(deps, id)).balanced) return false;
    if ((await dealSize(deps, id)) > limit) return false;
    if ((await limitBreaches(deps, id)).length) return false;
  }
  return true;
}
registerSkipRule('below_committee_limit', belowCommitteeLimit);

// a case that skipped the committee reaches the contract stage with its deals still draft: approve them as an automatic decision
onEnterStage('contract', async (deps, actor, c) => {
  for (const id of await dealIdsForCase(deps, c)) {
    const d = await getDeal(deps, id);
    if (d.status !== 'draft' || d.kind === 'purchase') continue;
    if (!(await dealBalance(deps, id)).balanced) throw new DomainError('معامله تراز نیست و تأیید نمی‌شود.', 'form');
    const limit = await committeeLimit(deps);
    await deps.db.q.insertInto('committee_decisions').values({
      case_id: d.case_id, deal_id: id, decision: 'approve', automatic: 1, decided_by: actor.userId, at: nowIso(deps),
      conditions: `تأیید خودکار: ارزش معامله زیر سقف کمیته (${(limit / 10).toLocaleString('fa-IR')} تومان) است.`,
    }).execute();
    await deps.db.q.updateTable('deals').set({ status: 'approved' }).where('id', '=', id).execute();
    await audit(deps, actor, 'committee.auto_approve', 'deal', id);
    await caseEvent(deps, actor, d.case_id, 'committee', 'معامله زیر سقف کمیته بود و خودکار تأیید شد.');
  }
});

/**
 * Opens contracts under a request for won need cards: one per winning supplier, linked when there are several.
 * Returns the ids of the new contract cases, in the order of their suppliers' first card.
 */
export async function createDealCase(deps: Deps, actor: Actor, requestId: number, input: { needIds: number[]; title?: string }): Promise<number[]> {
  requirePerm(actor, 'cases.write');
  const needIds = [...new Set(input.needIds ?? [])];
  ensure(needIds.length > 0, 'دست‌کم یک کارت نیاز برنده‌دار انتخاب کنید.', 'needIds');
  return await deps.db.tx(async () => {
    const r = await getCaseRow(deps, requestId);
    ensure(r.status === 'active', 'این درخواست بسته است.', 'form');
    ensure(r.kind === 'barter' && !r.parent_case_id && !isFractionalParent(r), 'قراردادهای جدا برای درخواست تهاتر اصلی است.', 'form');
    ensure(!(await dealOfCase(deps, r.id)), 'این درخواست خودش معامله دارد.', 'form');
    const q = deps.db.q;
    const needs = await q.selectFrom('case_needs as n').innerJoin('quotes as x', 'x.id', 'n.awarded_quote_id').innerJoin('parties as p', 'p.id', 'x.supplier_party_id')
      .select(['n.id', 'n.title', 'n.status', 'n.deal_case_id', 'x.supplier_party_id as supplierId', 'p.name as supplierName'])
      .where('n.case_id', '=', r.id).where('n.id', 'in', needIds).orderBy('n.id').execute();
    ensure(needs.length === needIds.length, 'هر کارت باید در همین درخواست باشد و برنده داشته باشد.', 'needIds');
    ensure(needs.every((n) => n.status === 'open' && !n.deal_case_id), 'کارتی که بسته است یا قرارداد دارد دوباره به قرارداد نمی‌رود.', 'needIds');
    const builder = await q.selectFrom('case_parties').select('party_id').where('case_id', '=', r.id).where('side', '=', 'builder').executeTakeFirst();
    if (!builder) throw new DomainError('سازندهٔ درخواست مشخص نیست.', 'form');
    const suppliers = [...new Set(needs.map((n) => n.supplierId))];
    const ids: number[] = [];
    for (const supplierId of suppliers) {
      const mine = needs.filter((n) => n.supplierId === supplierId);
      const id = await openCase(deps, actor, {
        kind: 'barter', barterType: 'simple', parentCaseId: r.id, projectId: r.project_id ?? undefined,
        title: (suppliers.length === 1 && input.title?.trim()) || `${mine.map((n) => n.title).join('، ')} — ${mine[0]!.supplierName}`,
        parties: [{ partyId: builder.party_id, side: 'builder' }, { partyId: supplierId, side: 'supplier' }],
      });
      ids.push(id);
      await q.updateTable('case_needs').set({ deal_case_id: id, updated_at: nowIso(deps) }).where('id', 'in', mine.map((n) => n.id)).execute();
      await caseEvent(deps, actor, r.id, 'child', `قرارداد با «${mine[0]!.supplierName}» برای ${mine.length.toLocaleString('fa-IR')} کارت باز شد.`);
    }
    if (ids.length > 1) {
      await q.updateTable('cases').set({ contract_group: ids[0]! }).where('id', 'in', ids).execute();
      await caseEvent(deps, actor, r.id, 'child', `${ids.length.toLocaleString('fa-IR')} قرارداد به‌هم‌بسته ساخته شد؛ با هم امضا می‌شوند.`);
    }
    for (const id of ids) {
      // the request already did the intake (builder, project, cards, experts): the contract starts at assessment
      await q.updateTable('case_tasks').set({ state: 'done', note: 'در درخواست مادر انجام شد.', done_by: actor.userId, done_at: nowIso(deps) })
        .where('case_id', '=', id).where('stage_key', '=', 'intake').where('state', 'not in', ['done', 'skipped']).execute();
      await advanceStage(deps, actor, id);
    }
    return ids;
  });
}

// linked contracts are signed together: none leaves its contract stage while another active one of its group is unsigned
registerGate('contract', async (deps, c) => {
  const waiting = (await linkedContracts(deps, c)).filter((k) => k.status === 'active' && !k.signed);
  return waiting.length ? `قرارداد همراه ${waiting.map((k) => k.number).join('، ')} هنوز امضا نشده؛ قراردادهای به‌هم‌بسته با هم به اجرا می‌روند.` : null;
});

/** The legs a deal case's deal starts with: each won card's goods and services, from the supplier to the builder. */
export async function legsFromWinners(deps: Deps, actor: Actor, c: CaseRow, dealId: number): Promise<number> {
  const rows = await deps.db.q.selectFrom('case_needs as n').innerJoin('quotes as x', 'x.id', 'n.awarded_quote_id')
    .select(['n.title', 'x.supplier_party_id as supplierId', 'x.goods_rials as goods', 'x.services_rials as services', 'x.delivery_days as days'])
    .where('n.deal_case_id', '=', c.id).orderBy('n.id').execute();
  if (!rows.length) return 0;
  const builder = await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', c.id).where('side', '=', 'builder').executeTakeFirstOrThrow();
  let n = 0;
  for (const w of rows) {
    const due = new Date(deps.clock().getTime() + w.days * 86_400_000).toISOString().slice(0, 10);
    if (w.goods > 0) n += (await addLeg(deps, actor, dealId, { fromPartyId: w.supplierId, toPartyId: builder.party_id, kind: 'goods', title: `کالای ${w.title}`, valueRials: w.goods, dueDay: due })).length;
    if (w.services > 0) n += (await addLeg(deps, actor, dealId, { fromPartyId: w.supplierId, toPartyId: builder.party_id, kind: 'service', title: `خدمات ${w.title}`, valueRials: w.services, dueDay: due })).length;
  }
  await autoDone(deps, actor, c.id, 'structuring', 'legs');
  return n;
}

// the cards of a deal case are resolved once its contract is signed (the case enters execution)
onEnterStage('execution', async (deps, actor, c) => {
  if (!c.parent_case_id) return;
  const r = await deps.db.q.updateTable('case_needs').set({ status: 'resolved', status_reason: 'قرارداد امضا شد', updated_at: nowIso(deps) })
    .where('deal_case_id', '=', c.id).where('status', '=', 'open').executeTakeFirst();
  if (changed(r) > 0) await caseEvent(deps, actor, c.parent_case_id, 'need', `کارت‌های معاملهٔ ${c.number} به قرارداد رسیدند.`);
});

// a finished deal case may finish its request
onEnterStage(CLOSED, async (deps, actor, c) => {
  if (c.parent_case_id) await closeRequestIfDone(deps, actor, c.parent_case_id);
});
// a cancelled or rejected deal case gives its open cards back to the request (they keep their winner), then the request may finish
onEnterStage(ENDED, async (deps, actor, c) => {
  if (!c.parent_case_id) return;
  const r = await deps.db.q.updateTable('case_needs').set({ deal_case_id: null, updated_at: nowIso(deps) }).where('deal_case_id', '=', c.id).where('status', '=', 'open').executeTakeFirst();
  if (changed(r) > 0) await caseEvent(deps, actor, c.parent_case_id, 'need', `معاملهٔ ${c.number} بسته شد و کارت‌هایش به درخواست برگشت.`);
  await closeRequestIfDone(deps, actor, c.parent_case_id);
});
