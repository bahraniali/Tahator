/**
 * Qualification: a score from five axes, a tier (A–D), a deal limit and a validity date for each party.
 *
 * Rules: a builder and a supplier are scored on their own five axes (decision 0031); each axis is 0–20, the score is their sum minus penalties from past disputes; tier A ≥ 80, B ≥ 65, C ≥ 50, else D;
 * a D party or an expired score blocks the qualification stage; a stage is skipped when every party already holds a valid score.
 * Penalties are written as a new score row, so the history of every score stays readable.
 * Never: deletes or edits an older score.
 */
import { audit, requirePerm, nowIso, today, type Actor, type Deps } from '../context.ts';
import { ensure } from '../../lib/errors.ts';
import { assertParty, getParty, partyContacts } from '../parties/parties.ts';
import { autoDone, registerGate, registerSkipRule, registerTaskCheck, type CaseRow } from '../board/cases.ts';
import { addDays } from '../../../../shared/time.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { everyAsync } from '../../lib/async.ts';
import { idOf } from '../../db/db.ts';
import { sql } from 'kysely';

export const AXES = ['legal', 'financial', 'technical', 'history', 'project'] as const;
/** The five axes for each kind of party (0031): a builder is judged on its project and delivery, a supplier on its capacity. */
export const AXES_BY_ROLE = {
  builder: ['legal', 'financial', 'project', 'history', 'delivery'],
  supplier: ['legal', 'financial', 'technical', 'history', 'capacity'],
} as const;
export type ScoreRole = keyof typeof AXES_BY_ROLE;
export type Axis = (typeof AXES)[number] | 'delivery' | 'capacity';

/** The role a party is scored as when none is named: builder if it builds, otherwise supplier. */
async function defaultScoreRole(deps: Deps, partyId: number): Promise<ScoreRole> {
  const b = await deps.db.q.selectFrom('party_roles').select('role').where('party_id', '=', partyId).where('role', '=', 'builder').executeTakeFirst();
  return b ? 'builder' : 'supplier';
}
export type Tier = 'A' | 'B' | 'C' | 'D';
export const SCORE_VALID_DAYS = 180;
/** Suggested deal limit per tier in rials (open decision 0007: the committee sets the real numbers). */
export const TIER_LIMIT_RIALS: Record<Tier, number> = { A: 200_000_000_000, B: 100_000_000_000, C: 40_000_000_000, D: 0 };

export function tierOf(score: number): Tier {
  return score >= 80 ? 'A' : score >= 65 ? 'B' : score >= 50 ? 'C' : 'D';
}

/** The newest score of a party, or null. */
export async function currentScore(deps: Deps, partyId: number) {
  const r = await deps.db.q.selectFrom('party_scores').selectAll().where('party_id', '=', partyId).orderBy('id', 'desc').limit(1).executeTakeFirst();
  if (!r) return null;
  return { role: (r.role ?? null) as ScoreRole | null, score: r.score, tier: r.tier as Tier, limitRials: r.limit_rials, penalty: r.penalty, axes: JSON.parse(r.axes) as Record<Axis, number>, computedAt: r.computed_at, validUntil: r.valid_until };
}

/** True when the party holds an unexpired score of tier A, B or C. */
export async function isQualified(deps: Deps, partyId: number): Promise<boolean> {
  const s = await currentScore(deps, partyId);
  return !!s && s.tier !== 'D' && s.validUntil >= today(deps);
}

/** Records a new score for a party from the five axes. */
export async function scoreParty(deps: Deps, actor: Actor, partyId: number, input: { axes: Partial<Record<Axis, number>>; limitRials?: number; note?: string; role?: ScoreRole }): Promise<number> {
  requirePerm(actor, 'qualification.write');
  await assertParty(deps, partyId);
  const role: ScoreRole = input.role && input.role in AXES_BY_ROLE ? input.role : await defaultScoreRole(deps, partyId);
  const axes = {} as Record<string, number>;
  for (const a of AXES_BY_ROLE[role]) {
    const v = Number(input.axes?.[a] ?? NaN);
    ensure(Number.isInteger(v) && v >= 0 && v <= 20, 'هر محور عددی صحیح از ۰ تا ۲۰ است.', a);
    axes[a] = v;
  }
  if (input.limitRials !== undefined) ensure(isValidRials(input.limitRials) && input.limitRials >= 0, 'سقف معامله را درست وارد کنید.', 'limitRials');
  const prev = await currentScore(deps, partyId);
  const penalty = prev?.penalty ?? 0;
  const score = Math.max(0, Object.values(axes).reduce((s, v) => s + v, 0) - penalty);
  const tier = tierOf(score);
  const limit = tier === 'D' ? 0 : input.limitRials ?? TIER_LIMIT_RIALS[tier];
  return deps.db.tx(async () => {
    const id = idOf(await deps.db.q.insertInto('party_scores').values({
      party_id: partyId, role, axes: JSON.stringify(axes), score, tier, limit_rials: limit, penalty, computed_by: actor.userId, computed_at: nowIso(deps), valid_until: addDays(today(deps), SCORE_VALID_DAYS),
    }).executeTakeFirstOrThrow());
    await audit(deps, actor, 'party.score', 'party', partyId, { score, tier });
    const waiting = await deps.db.q.selectFrom('cases as c').innerJoin('case_parties as cp', 'cp.case_id', 'c.id').select('c.id')
      .where('cp.party_id', '=', partyId).where('c.status', '=', 'active').where('c.stage_key', '=', 'qualification').execute();
    for (const c of waiting) {
      if (await allPartiesScored(deps, c.id)) await autoDone(deps, actor, c.id, 'qualification', 'score');
    }
    return id;
  });
}

/** Lowers a party's score after a proven breach (from a dispute); writes a new score row. */
export async function penalize(deps: Deps, actor: Actor | null, partyId: number, points: number, reason: string): Promise<void> {
  const prev = await currentScore(deps, partyId);
  const raw = prev ? Object.values(prev.axes).reduce((s, v) => s + (v ?? 0), 0) : 50;
  const penalty = (prev?.penalty ?? 0) + points;
  const score = Math.max(0, raw - penalty);
  const tier = tierOf(score);
  const limit = tier === 'D' ? 0 : Math.min(prev?.limitRials ?? TIER_LIMIT_RIALS[tier], TIER_LIMIT_RIALS[tier]);
  await deps.db.q.insertInto('party_scores').values({
    party_id: partyId, role: prev?.role ?? null, axes: JSON.stringify(prev?.axes ?? { legal: 10, financial: 10, technical: 10, history: 10, project: 10 }), score, tier, limit_rials: limit, penalty,
    computed_by: actor?.userId ?? null, computed_at: nowIso(deps), valid_until: prev?.validUntil ?? addDays(today(deps), SCORE_VALID_DAYS),
  }).execute();
  await audit(deps, actor, 'party.penalty', 'party', partyId, { points, reason });
}

async function casePartyIds(deps: Deps, caseId: number): Promise<number[]> {
  const rows = await deps.db.q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id').select('cp.party_id').distinct()
    .where('cp.case_id', '=', caseId).where('p.is_platform', '=', 0).execute();
  return rows.map((r) => r.party_id);
}

async function allPartiesScored(deps: Deps, caseId: number): Promise<boolean> {
  const ids = await casePartyIds(deps, caseId);
  return ids.length > 0 && (await everyAsync(ids, async (p) => (await currentScore(deps, p)) !== null));
}

/** Why the qualification stage cannot close: parties without a valid score, or with tier D. */
async function qualificationGate(deps: Deps, c: CaseRow): Promise<string | null> {
  const ids = await casePartyIds(deps, c.id);
  if (ids.length === 0) return 'هنوز طرفی به پرونده اضافه نشده است.';
  const bad: string[] = [];
  for (const id of ids) {
    const s = await currentScore(deps, id);
    const name = (await deps.db.q.selectFrom('parties').select('name').where('id', '=', id).executeTakeFirstOrThrow()).name;
    if (!s) bad.push(`«${name}» هنوز امتیاز اعتبارسنجی ندارد.`);
    else if (s.validUntil < today(deps)) bad.push(`اعتبار امتیاز «${name}» تمام شده است.`);
    else if (s.tier === 'D') bad.push(`«${name}» رتبه D دارد و طبق قاعده وارد معامله نمی‌شود.`);
  }
  return bad.length ? bad.join(' ') : null;
}

registerGate('qualification', qualificationGate);
/** A supplier joins in the agreement phase; it is checked by the same rule before the deal goes to the committee. */
registerGate('structuring', qualificationGate);
registerTaskCheck('qualification', 'score', async (deps, c) => await allPartiesScored(deps, c.id));
registerSkipRule('all_parties_qualified', async (deps, c) => {
  const ids = await casePartyIds(deps, c.id);
  return ids.length >= 2 && (await everyAsync(ids, (p) => isQualified(deps, p)));
});

/** A party's page: profile, score, cases and whether it can sign in to the portal. */
export async function partyProfile(deps: Deps, actor: Actor, id: number) {
  const p = await getParty(deps, actor, id);
  return {
    ...p,
    score: await currentScore(deps, id),
    cases: await deps.db.q.selectFrom('case_parties as cp').innerJoin('cases as c', 'c.id', 'cp.case_id')
      .select(['c.id', 'c.number', 'c.title', 'cp.side', 'c.status']).where('cp.party_id', '=', id).orderBy('c.id', 'desc').execute(),
    hasPortalUser: !!(await deps.db.q.selectFrom('users').select('id').where('party_id', '=', id).where('kind', '=', 'party').executeTakeFirst()),
    contacts: await partyContacts(deps, id),
    scoreAxes: AXES_BY_ROLE,
    defaultScoreRole: await defaultScoreRole(deps, id),
    referrerName: p.referrerPartyId ? (await deps.db.q.selectFrom('parties').select('name').where('id', '=', p.referrerPartyId).executeTakeFirst())?.name ?? null : null,
    referrals: await deps.db.q.selectFrom('parties').select(['id', 'name']).where('referrer_party_id', '=', id).orderBy('id').execute(),
  };
}

/** Parties whose outgoing value in a deal is above their deal limit (the committee must then write an override reason). */
export async function limitBreaches(deps: Deps, dealId: number): Promise<string[]> {
  const rows = await deps.db.q.selectFrom('deal_legs as l').innerJoin('parties as p', 'p.id', 'l.from_party_id')
    .select(['l.from_party_id as partyId', sql<string>`MAX(p.name)`.as('name'), sql<number>`SUM(l.value_rials)`.as('sent')])
    .where('l.deal_id', '=', dealId).where('p.is_platform', '=', 0).groupBy('l.from_party_id').execute();
  const out: string[] = [];
  for (const r of rows) {
    const s = await currentScore(deps, r.partyId);
    if (!s) continue;
    if (Number(r.sent) > s.limitRials) out.push(`تعهد «${r.name}» در این معامله از سقف اعتبارش بیشتر است.`);
  }
  return out;
}
