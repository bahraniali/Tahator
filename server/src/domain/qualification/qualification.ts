/**
 * Qualification: a score from five axes, a tier (A–D), a deal limit and a validity date for each party.
 *
 * Rules: each axis is 0–20, the score is their sum minus penalties from past disputes; tier A ≥ 80, B ≥ 65, C ≥ 50, else D;
 * a D party or an expired score blocks the qualification stage; a stage is skipped when every party already holds a valid score.
 * Penalties are written as a new score row, so the history of every score stays readable.
 * Never: deletes or edits an older score.
 */
import { audit, requirePerm, nowIso, today, type Actor, type Deps } from '../context.ts';
import { ensure } from '../../lib/errors.ts';
import { assertParty, getParty } from '../parties/parties.ts';
import { autoDone, registerGate, registerSkipRule, type CaseRow } from '../board/cases.ts';
import { addDays } from '../../../../shared/time.ts';
import { isValidRials } from '../../../../shared/money.ts';

export const AXES = ['legal', 'financial', 'technical', 'history', 'project'] as const;
export type Axis = (typeof AXES)[number];
export type Tier = 'A' | 'B' | 'C' | 'D';
export const SCORE_VALID_DAYS = 180;
/** Suggested deal limit per tier in rials (open decision 0007: the committee sets the real numbers). */
export const TIER_LIMIT_RIALS: Record<Tier, number> = { A: 200_000_000_000, B: 100_000_000_000, C: 40_000_000_000, D: 0 };

export function tierOf(score: number): Tier {
  return score >= 80 ? 'A' : score >= 65 ? 'B' : score >= 50 ? 'C' : 'D';
}

interface ScoreRow { id: number; party_id: number; axes: string; score: number; tier: Tier; limit_rials: number; penalty: number; computed_at: string; valid_until: string }

/** The newest score of a party, or null. */
export function currentScore(deps: Deps, orgId: number, partyId: number) {
  const r = deps.db.get<ScoreRow>('SELECT * FROM party_scores WHERE org_id = ? AND party_id = ? ORDER BY id DESC LIMIT 1', orgId, partyId);
  if (!r) return null;
  return { score: r.score, tier: r.tier, limitRials: r.limit_rials, penalty: r.penalty, axes: JSON.parse(r.axes) as Record<Axis, number>, computedAt: r.computed_at, validUntil: r.valid_until };
}

/** True when the party holds an unexpired score of tier A, B or C. */
export function isQualified(deps: Deps, orgId: number, partyId: number): boolean {
  const s = currentScore(deps, orgId, partyId);
  return !!s && s.tier !== 'D' && s.validUntil >= today(deps);
}

/** Records a new score for a party from the five axes. */
export function scoreParty(deps: Deps, actor: Actor, partyId: number, input: { axes: Partial<Record<Axis, number>>; limitRials?: number; note?: string }): number {
  requirePerm(actor, 'qualification.write');
  assertParty(deps, actor.orgId, partyId);
  const axes = {} as Record<Axis, number>;
  for (const a of AXES) {
    const v = Number(input.axes?.[a] ?? NaN);
    ensure(Number.isInteger(v) && v >= 0 && v <= 20, 'هر محور عددی صحیح از ۰ تا ۲۰ است.', a);
    axes[a] = v;
  }
  if (input.limitRials !== undefined) ensure(isValidRials(input.limitRials) && input.limitRials >= 0, 'سقف معامله را درست وارد کنید.', 'limitRials');
  const prev = currentScore(deps, actor.orgId, partyId);
  const penalty = prev?.penalty ?? 0;
  const score = Math.max(0, AXES.reduce((s, a) => s + axes[a], 0) - penalty);
  const tier = tierOf(score);
  const limit = tier === 'D' ? 0 : input.limitRials ?? TIER_LIMIT_RIALS[tier];
  return deps.db.tx(() => {
    const id = deps.db.run(
      'INSERT INTO party_scores (org_id, party_id, axes, score, tier, limit_rials, penalty, computed_by, computed_at, valid_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      actor.orgId, partyId, JSON.stringify(axes), score, tier, limit, penalty, actor.userId, nowIso(deps), addDays(today(deps), SCORE_VALID_DAYS),
    ).id;
    audit(deps, actor, 'party.score', 'party', partyId, { score, tier });
    for (const c of deps.db.all<{ id: number }>("SELECT c.id FROM cases c JOIN case_parties cp ON cp.case_id = c.id WHERE c.org_id = ? AND cp.party_id = ? AND c.status = 'active' AND c.stage_key = 'qualification'", actor.orgId, partyId)) {
      if (allPartiesScored(deps, actor.orgId, c.id)) autoDone(deps, actor, c.id, 'qualification', 'score');
    }
    return id;
  });
}

/** Lowers a party's score after a proven breach (from a dispute); writes a new score row. */
export function penalize(deps: Deps, actor: Actor | null, orgId: number, partyId: number, points: number, reason: string): void {
  const prev = currentScore(deps, orgId, partyId);
  const raw = prev ? AXES.reduce((s, a) => s + (prev.axes[a] ?? 0), 0) : 50;
  const penalty = (prev?.penalty ?? 0) + points;
  const score = Math.max(0, raw - penalty);
  const tier = tierOf(score);
  const limit = tier === 'D' ? 0 : Math.min(prev?.limitRials ?? TIER_LIMIT_RIALS[tier], TIER_LIMIT_RIALS[tier]);
  deps.db.run(
    'INSERT INTO party_scores (org_id, party_id, axes, score, tier, limit_rials, penalty, computed_by, computed_at, valid_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    orgId, partyId, JSON.stringify(prev?.axes ?? { legal: 10, financial: 10, technical: 10, history: 10, project: 10 }), score, tier, limit, penalty, actor?.userId ?? null, nowIso(deps), prev?.validUntil ?? addDays(today(deps), SCORE_VALID_DAYS),
  );
  audit(deps, actor, 'party.penalty', 'party', partyId, { points, reason });
}

function casePartyIds(deps: Deps, caseId: number): number[] {
  return deps.db.all<{ party_id: number }>('SELECT DISTINCT cp.party_id FROM case_parties cp JOIN parties p ON p.id = cp.party_id WHERE cp.case_id = ? AND p.is_platform = 0', caseId).map((r) => r.party_id);
}

function allPartiesScored(deps: Deps, orgId: number, caseId: number): boolean {
  const ids = casePartyIds(deps, caseId);
  return ids.length > 0 && ids.every((p) => currentScore(deps, orgId, p) !== null);
}

/** Why the qualification stage cannot close: parties without a valid score, or with tier D. */
function qualificationGate(deps: Deps, c: CaseRow): string | null {
  const ids = casePartyIds(deps, c.id);
  if (ids.length === 0) return 'هنوز طرفی به پرونده اضافه نشده است.';
  const bad: string[] = [];
  for (const id of ids) {
    const s = currentScore(deps, c.org_id, id);
    const name = deps.db.get<{ name: string }>('SELECT name FROM parties WHERE id = ?', id)!.name;
    if (!s) bad.push(`«${name}» هنوز امتیاز اعتبارسنجی ندارد.`);
    else if (s.validUntil < today(deps)) bad.push(`اعتبار امتیاز «${name}» تمام شده است.`);
    else if (s.tier === 'D') bad.push(`«${name}» رتبه D دارد و طبق قاعده وارد معامله نمی‌شود.`);
  }
  return bad.length ? bad.join(' ') : null;
}

registerGate('qualification', qualificationGate);
registerSkipRule('all_parties_qualified', (deps, c) => {
  const ids = casePartyIds(deps, c.id);
  return ids.length >= 2 && ids.every((p) => isQualified(deps, c.org_id, p));
});

/** A party's page: profile, score, cases and whether it can sign in to the portal. */
export function partyProfile(deps: Deps, actor: Actor, id: number) {
  const p = getParty(deps, actor, id);
  return {
    ...p,
    score: currentScore(deps, actor.orgId, id),
    cases: deps.db.all<{ id: number; number: string; title: string; side: string; status: string }>(
      'SELECT c.id, c.number, c.title, cp.side, c.status FROM case_parties cp JOIN cases c ON c.id = cp.case_id WHERE c.org_id = ? AND cp.party_id = ? ORDER BY c.id DESC', actor.orgId, id,
    ),
    hasPortalUser: !!deps.db.get("SELECT 1 FROM users WHERE org_id = ? AND party_id = ? AND kind = 'party'", actor.orgId, id),
  };
}

/** Parties whose outgoing value in a deal is above their deal limit (the committee must then write an override reason). */
export function limitBreaches(deps: Deps, orgId: number, dealId: number): string[] {
  const rows = deps.db.all<{ party_id: number; name: string; out: number }>(
    `SELECT l.from_party_id party_id, p.name, SUM(l.value_rials) out FROM deal_legs l JOIN parties p ON p.id = l.from_party_id
     WHERE l.deal_id = ? AND p.is_platform = 0 GROUP BY l.from_party_id`, dealId,
  );
  const out: string[] = [];
  for (const r of rows) {
    const s = currentScore(deps, orgId, r.party_id);
    if (!s) continue;
    if (r.out > s.limitRials) out.push(`تعهد «${r.name}» در این معامله از سقف اعتبارش بیشتر است.`);
  }
  return out;
}
