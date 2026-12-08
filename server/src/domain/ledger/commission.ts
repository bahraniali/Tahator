/**
 * The referrer's commission (decision 0033): when a deal's first contract is signed, the referrer who introduced the case's builder
 * is owed its commission on what the builder gives in the deal, paid out of the company's income.
 *
 * Rules: one journal per deal (ref «referrer:<deal>»), written in the signing transaction; amount = builder's outgoing legs × commission_bp, rounded down;
 * nothing is written without a referrer, a commission or a value.
 * Never: changes a posted commission (a correction is a new journal); pays a commission on an amendment.
 */
import type { Actor, Deps } from '../context.ts';
import { postJournal } from './ledger.ts';
import { sql } from 'kysely';

/** Posts the referrer's commission for a deal; returns the amount (0 when there is none). */
export async function postReferrerCommission(deps: Deps, actor: Actor, dealId: number): Promise<number> {
  const q = deps.db.q;
  const d = await q.selectFrom('deals as d').innerJoin('cases as c', 'c.id', 'd.case_id').select(['d.id', 'c.id as caseId', 'c.parent_case_id as parentId']).where('d.id', '=', dealId).executeTakeFirst();
  if (!d) return 0;
  // the builder of this case, or of the request it belongs to
  const caseIds = d.parentId ? [d.caseId, d.parentId] : [d.caseId];
  const builder = await q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id').leftJoin('parties as r', 'r.id', 'p.referrer_party_id')
    .select(['p.id', 'p.referrer_party_id as referrerId', 'r.commission_bp as bp', 'r.name as referrerName'])
    .where('cp.case_id', 'in', caseIds).where('cp.side', '=', 'builder').orderBy('cp.case_id', 'desc').limit(1).executeTakeFirst();
  if (!builder?.referrerId || !builder.bp) return 0;
  const gives = Number((await q.selectFrom('deal_legs').select(sql<string>`CAST(COALESCE(SUM(value_rials), 0) AS CHAR)`.as('s'))
    .where('deal_id', '=', dealId).where('from_party_id', '=', builder.id).executeTakeFirstOrThrow()).s);
  const amount = Math.floor((gives * builder.bp) / 10000);
  if (amount <= 0) return 0;
  await postJournal(deps, actor, {
    dealId, kind: 'referrer_commission', ref: `referrer:${dealId}`, memo: `کمیسیون معرف (${builder.referrerName})`,
    lines: [{ account: 'platform:fees', amount: -amount }, { account: `party:${builder.referrerId}`, amount }],
  });
  return amount;
}
