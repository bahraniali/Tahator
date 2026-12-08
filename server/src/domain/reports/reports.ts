/**
 * The owner's summary: where cases stand, obligation health, disputes by step, money exposure and the liquidity queue.
 *
 * Rules: every number is computed from records at the moment of the request; nothing is estimated or typed by hand.
 * Never: shows a sealed value; mixes in a cancelled deal's numbers.
 */
import { requirePerm, today, type Actor, type Deps } from '../context.ts';
import { health, type ObligationRow } from '../execution/obligations.ts';
import { STEP_NAME } from '../disputes/disputes.ts';
import { poolCash } from '../liquidity/capital.ts';
import { lateTodos } from '../tasks/todos.ts';
import { sql } from 'kysely';

export async function summary(deps: Deps, actor: Actor) {
  requirePerm(actor, 'reports.read');
  const t = today(deps);
  const q = deps.db.q;
  const n = sql<number>`COUNT(*)`.as('n');
  const byStage = (await q.selectFrom('cases').select(['kind', 'stage_key as stage', n]).where('status', '=', 'active').groupBy(['kind', 'stage_key']).execute())
    .map((r) => ({ ...r, n: Number(r.n) }));
  const closed = (await q.selectFrom('cases').select(['status', n]).where('status', '<>', 'active').groupBy('status').execute())
    .map((r) => ({ ...r, n: Number(r.n) }));
  const obligations = await q.selectFrom('obligations as o').innerJoin('deals as d', 'd.id', 'o.deal_id')
    .selectAll('o').where('d.status', '<>', 'cancelled').execute() as ObligationRow[];
  const h = { green: 0, yellow: 0, red: 0, accepted: 0, total: obligations.length };
  for (const o of obligations) {
    // accepted work is its own part of the bar; health is only for what is still owed (the four parts add up to total)
    if (o.state === 'accepted') h.accepted++;
    else h[health(o, t)]++;
  }
  const disputes = (await q.selectFrom('disputes').select(['step', n]).where('status', '=', 'open').groupBy('step').execute())
    .map((d) => ({ step: d.step, n: Number(d.n), name: STEP_NAME[d.step] }));
  const total = (col: string) => sql<string>`CAST(COALESCE(SUM(${sql.ref(col)}), 0) AS CHAR)`.as('v');
  const value = await q.selectFrom('deal_legs as l').innerJoin('deals as d', 'd.id', 'l.deal_id').select(total('l.value_rials'))
    .where('d.status', 'in', ['contracted', 'executing', 'delivered']).where('l.kind', '<>', 'cash').executeTakeFirstOrThrow();
  const exposure = await q.selectFrom('positions').select([total('exposure_rials'), n]).where('status', '=', 'open').executeTakeFirstOrThrow();
  const liquidity = await q.selectFrom('liquidity_requests').select([total('expected_rials'), n]).where('status', 'in', ['queued', 'offered']).executeTakeFirstOrThrow();
  const purchases = await q.selectFrom('deals as d').innerJoin('deal_legs as l', (j) => j.onRef('l.deal_id', '=', 'd.id').on('l.kind', '=', 'cash'))
    .select([total('l.value_rials'), n]).where('d.kind', '=', 'purchase').where('d.status', '<>', 'cancelled').executeTakeFirstOrThrow();
  return {
    today: t,
    casesByStage: byStage,
    casesClosed: closed,
    obligations: h,
    disputes,
    activeDealValueRials: Number(value.v),
    purchases: { count: Number(purchases.n), valueRials: Number(purchases.v) },
    platform: { openPositions: Number(exposure.n), exposureRials: Number(exposure.v), poolCashRials: await poolCash(deps) },
    liquidityQueue: { count: Number(liquidity.n), expectedRials: Number(liquidity.v) },
    lateTodos: await lateTodos(deps),
  };
}
