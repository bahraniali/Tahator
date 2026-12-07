/**
 * Matching: for a request, suggest the other side — offers for a need, needs and builders' free assets for an offer —
 * scored by category, region, value fit and the counterparty's qualification tier, each with the reasons shown.
 *
 * Rules: a suggestion is advice; the broker decides; every score comes with its reasons in plain words.
 * Never: suggests a party with tier D or the requester itself.
 */
import { requirePerm, type Actor, type Deps } from '../context.ts';
import { NotFound } from '../../lib/errors.ts';
import { currentScore } from '../qualification/qualification.ts';

interface Candidate { requestId: number | null; offeringId: number | null; partyId: number; partyName: string; category: string; region: string | null; valueRials: number | null; title: string }

const norm = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export async function matchesFor(deps: Deps, actor: Actor, requestId: number) {
  requirePerm(actor, 'cases.read');
  const r = await deps.db.get<{ id: number; party_id: number; direction: string; category: string; region: string | null; est_value_rials: number | null }>('SELECT * FROM requests WHERE id = ? AND org_id = ?', requestId, actor.orgId);
  if (!r) throw new NotFound('درخواست پیدا نشد.');
  const cands: Candidate[] = [];
  if (r.direction === 'need') {
    cands.push(...(await deps.db.all<Candidate>(
              `SELECT NULL requestId, o.id offeringId, p.id partyId, p.name partyName, o.category, o.region, COALESCE(o.barter_price_rials, o.cash_price_rials) valueRials, o.title
       FROM offerings o JOIN parties p ON p.id = o.supplier_party_id WHERE o.org_id = ? AND o.active = 1 AND p.id <> ?`, actor.orgId, r.party_id)));
    cands.push(...(await deps.db.all<Candidate>(
              `SELECT q.id requestId, NULL offeringId, p.id partyId, p.name partyName, q.category, q.region, q.est_value_rials valueRials, q.title
       FROM requests q JOIN parties p ON p.id = q.party_id WHERE q.org_id = ? AND q.direction = 'offer' AND q.status = 'new' AND q.party_id <> ?`, actor.orgId, r.party_id)));
  } else if (r.direction === 'offer') {
    cands.push(...(await deps.db.all<Candidate>(
              `SELECT q.id requestId, NULL offeringId, p.id partyId, p.name partyName, q.category, q.region, q.est_value_rials valueRials, q.title
       FROM requests q JOIN parties p ON p.id = q.party_id WHERE q.org_id = ? AND q.direction = 'need' AND q.status = 'new' AND q.party_id <> ?`, actor.orgId, r.party_id)));
    cands.push(...(await deps.db.all<Candidate>(
              `SELECT NULL requestId, NULL offeringId, p.id partyId, p.name partyName, '' category, pr.city region, a.base_value_rials valueRials, CONCAT(a.title, ' — ', COALESCE(pr.name, 'بدون پروژه')) title
       FROM assets a JOIN parties p ON p.id = a.owner_party_id LEFT JOIN projects pr ON pr.id = a.project_id
       WHERE a.org_id = ? AND a.status IN ('free', 'locked') AND p.id <> ? AND (SELECT COALESCE(SUM(share_bp), 0) FROM asset_shares s WHERE s.asset_id = a.id AND s.status IN ('provisional', 'final', 'blocked')) < 10000`, actor.orgId, r.party_id)));
  }
  const out = [];
  for (const c of cands) {
    const why: string[] = [];
    let score = 0;
    if (c.category && norm(c.category) === norm(r.category)) { score += 40; why.push('هم‌دسته'); }
    else if (c.category && (norm(c.category).includes(norm(r.category)) || norm(r.category).includes(norm(c.category)))) { score += 25; why.push('دسته نزدیک'); }
    if (r.region && c.region && norm(c.region) === norm(r.region)) { score += 20; why.push('هم‌منطقه'); }
    if (r.est_value_rials && c.valueRials) {
      const fit = Math.min(r.est_value_rials, c.valueRials) / Math.max(r.est_value_rials, c.valueRials);
      score += Math.round(fit * 20);
      if (fit >= 0.7) why.push('ارزش نزدیک');
      else if (c.valueRials > r.est_value_rials) why.push('ارزش بیشتر؛ مناسب تهاتر چندطرفه یا با مابه‌التفاوت');
    }
    const s = await currentScore(deps, actor.orgId, c.partyId);
    if (s?.tier === 'D') continue;
    score += s ? { A: 20, B: 15, C: 8, D: 0 }[s.tier] : 5;
    why.push(s ? `رتبه ${s.tier}` : 'هنوز اعتبارسنجی نشده');
    if (score < 30) continue;
    out.push({ ...c, score, why });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 10);
}
