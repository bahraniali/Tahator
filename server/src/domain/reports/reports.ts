/**
 * The owner's summary: where cases stand, obligation health, disputes by step, money exposure and the liquidity queue.
 *
 * Rules: every number is computed from records at the moment of the request; nothing is estimated or typed by hand.
 * Never: shows a sealed value; shows numbers of another organisation.
 */
import { requirePerm, today, type Actor, type Deps } from '../context.ts';
import { health, type ObligationRow } from '../execution/obligations.ts';
import { STEP_NAME } from '../disputes/disputes.ts';

export async function summary(deps: Deps, actor: Actor) {
  requirePerm(actor, 'reports.read');
  const t = today(deps);
  const org = actor.orgId;
  const byStage = await deps.db.all<{ kind: string; stage: string; n: number }>("SELECT kind, stage_key stage, COUNT(*) n FROM cases WHERE org_id = ? AND status = 'active' GROUP BY kind, stage_key", org);
  const closed = await deps.db.all<{ status: string; n: number }>("SELECT status, COUNT(*) n FROM cases WHERE org_id = ? AND status <> 'active' GROUP BY status", org);
  const obligations = await deps.db.all<ObligationRow>("SELECT o.* FROM obligations o JOIN deals d ON d.id = o.deal_id WHERE o.org_id = ? AND d.status <> 'cancelled'", org);
  const h = { green: 0, yellow: 0, red: 0, accepted: 0, total: obligations.length };
  for (const o of obligations) {
    if (o.state === 'accepted') h.accepted++;
    h[health(o, t)]++;
  }
  const disputes = (await deps.db.all<{ step: number; n: number }>("SELECT step, COUNT(*) n FROM disputes WHERE org_id = ? AND status = 'open' GROUP BY step", org)).map((d) => ({ ...d, name: STEP_NAME[d.step] }));
  const value = (await deps.db.get<{ v: number | null }>("SELECT SUM(l.value_rials) v FROM deal_legs l JOIN deals d ON d.id = l.deal_id WHERE d.org_id = ? AND d.status IN ('contracted', 'executing', 'delivered') AND l.kind <> 'cash'", org))!.v ?? 0;
  const exposure = (await deps.db.get<{ v: number | null; n: number }>("SELECT SUM(exposure_rials) v, COUNT(*) n FROM positions WHERE org_id = ? AND status = 'open'", org))!;
  const pool = -Number(await deps.db.sumBig("SELECT COALESCE(SUM(amount_rials), 0) FROM postings WHERE org_id = ? AND account = 'pool'", org));
  const liquidity = (await deps.db.get<{ n: number; v: number | null }>("SELECT COUNT(*) n, SUM(expected_rials) v FROM liquidity_requests WHERE org_id = ? AND status IN ('queued', 'offered')", org))!;
  const purchases = (await deps.db.get<{ n: number; v: number | null }>("SELECT COUNT(*) n, SUM(l.value_rials) v FROM deals d JOIN deal_legs l ON l.deal_id = d.id AND l.kind = 'cash' WHERE d.org_id = ? AND d.kind = 'purchase' AND d.status <> 'cancelled'", org))!;
  return {
    today: t,
    casesByStage: byStage,
    casesClosed: closed,
    obligations: h,
    disputes,
    activeDealValueRials: value,
    purchases: { count: purchases.n, valueRials: purchases.v ?? 0 },
    platform: { openPositions: exposure.n, exposureRials: exposure.v ?? 0, poolCashRials: pool },
    liquidityQueue: { count: liquidity.n, expectedRials: liquidity.v ?? 0 },
  };
}
