/**
 * The owner's summary: what is moving before an agreement (requests waiting, needs by step, work stuck for a week), where cases stand,
 * obligation health, disputes by step, money exposure and the liquidity queue.
 *
 * Rules: every number is computed from records at the moment of the request; nothing is estimated or typed by hand.
 * Never: shows a sealed value; mixes in a cancelled deal's numbers.
 */
import { can, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { listNeeds, type NeedStep } from '../work/needs.ts';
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
    before: await beforeAgreement(deps, actor),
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

/** A need that has not moved for this many days counts as stuck. */
export const STUCK_DAYS = 7;

/** Where needs stand in the funnel, grouped as the dashboard shows them. */
const FUNNEL: Record<string, NeedStep[]> = { pricing: ['ask', 'waiting_offers', 'declined'], builder: ['send', 'waiting_builder'], ready: ['agree'] };

/**
 * The work before an agreement (decision 0045): requests waiting for review, open needs by where they stand, and needs that have not
 * moved for a week with whose they are. Without permission to see needs, only the request count is given.
 */
async function beforeAgreement(deps: Deps, actor: Actor) {
  const r = await deps.db.q.selectFrom('requests').select([sql<number>`COUNT(*)`.as('n'), sql<string | null>`MIN(created_at)`.as('oldest')]).where('status', '=', 'new').executeTakeFirstOrThrow();
  const now = Date.parse(nowIso(deps));
  const days = (iso: string | null) => (iso ? Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000)) : 0);
  const newRequests = { n: Number(r.n), oldestDays: days(r.oldest) };
  if (!can(actor, 'cases.read')) return { newRequests, funnel: { pricing: 0, builder: 0, ready: 0 }, openNeeds: 0, stuck: [] };
  const needs = (await listNeeds(deps, actor)).filter((x) => x.step !== 'in_agreement');
  const funnel = Object.fromEntries(Object.entries(FUNNEL).map(([k, steps]) => [k, needs.filter((x) => steps.includes(x.step)).length])) as Record<keyof typeof FUNNEL, number>;
  const stuck = needs.map((x) => ({ id: x.id, title: x.title, stepLabel: x.stepLabel, ownerName: x.ownerName, builderName: x.builderName, days: days(x.updatedAt) }))
    .filter((x) => x.days >= STUCK_DAYS).sort((a, b) => b.days - a.days).slice(0, 5);
  return { newRequests, funnel, openNeeds: needs.length, stuck };
}
