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
import { sql } from 'kysely';

interface Candidate { requestId: number | null; offeringId: number | null; partyId: number; partyName: string; category: string | null; categoryId: number | null; region: string | null; valueRials: number | null; title: string }

const norm = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export async function matchesFor(deps: Deps, actor: Actor, requestId: number) {
  requirePerm(actor, 'cases.read');
  const r = await deps.db.q.selectFrom('requests').select(['id', 'party_id', 'direction', 'category', 'category_id', 'region', 'est_value_rials']).where('id', '=', requestId).executeTakeFirst();
  if (!r) throw new NotFound('درخواست پیدا نشد.');
  const q = deps.db.q;
  const offerings = () => q.selectFrom('offerings as o').innerJoin('parties as p', 'p.id', 'o.supplier_party_id')
    .select([sql<null>`NULL`.as('requestId'), 'o.id as offeringId', 'p.id as partyId', 'p.name as partyName', 'o.category', 'o.category_id as categoryId', 'o.region',
      sql<number | null>`COALESCE(o.barter_price_rials, o.cash_price_rials)`.as('valueRials'), 'o.title'])
    .where('o.active', '=', 1).where('o.review_status', '=', 'ok').where('p.id', '<>', r.party_id);
  const requests = (direction: 'offer' | 'need') => q.selectFrom('requests as x').innerJoin('parties as p', 'p.id', 'x.party_id')
    .select(['x.id as requestId', sql<null>`NULL`.as('offeringId'), 'p.id as partyId', 'p.name as partyName', 'x.category', 'x.category_id as categoryId', 'x.region', 'x.est_value_rials as valueRials', 'x.title'])
    .where('x.direction', '=', direction).where('x.status', 'in', direction === 'need' ? ['new', 'in_case'] : ['new']).where('x.party_id', '<>', r.party_id);
  const cands: Candidate[] = [];
  if (r.direction === 'need') {
    cands.push(...(await offerings().execute()), ...(await requests('offer').execute()));
  } else if (r.direction === 'offer') {
    cands.push(...(await requests('need').execute()));
    cands.push(...(await q.selectFrom('assets as a').innerJoin('parties as p', 'p.id', 'a.owner_party_id').leftJoin('projects as pr', 'pr.id', 'a.project_id')
      .select([sql<null>`NULL`.as('requestId'), sql<null>`NULL`.as('offeringId'), 'p.id as partyId', 'p.name as partyName', sql<string>`''`.as('category'), sql<null>`NULL`.as('categoryId'), 'pr.city as region',
        'a.base_value_rials as valueRials', sql<string>`CONCAT(a.title, ' — ', COALESCE(pr.name, 'بدون پروژه'))`.as('title')])
      .where('a.status', 'in', ['free', 'locked']).where('a.review_status', '=', 'ok').where('p.id', '<>', r.party_id)
      .where(sql<number>`(SELECT COALESCE(SUM(s.share_bp), 0) FROM asset_shares s WHERE s.asset_id = a.id AND s.status IN ('provisional', 'final', 'blocked'))`, '<', 10000)
      .execute()));
  }
  // Fixed tree first: the same node, then the same top category; free text from before the tree falls back to words.
  const tops = new Map((await q.selectFrom('categories').select(['id', 'parent_id']).execute()).map((x) => [x.id, x.parent_id ?? x.id]));
  const top = (id: number | null) => (id ? tops.get(id) ?? null : null);
  const out = [];
  for (const c of cands) {
    const why: string[] = [];
    let score = 0;
    if (c.categoryId && r.category_id) {
      if (c.categoryId === r.category_id) { score += 40; why.push('هم‌دسته'); }
      else if (top(c.categoryId) === top(r.category_id)) { score += 25; why.push('دسته نزدیک'); }
    } else if (c.category && r.category && norm(c.category) === norm(r.category)) { score += 40; why.push('هم‌دسته'); }
    else if (c.category && r.category && (norm(c.category).includes(norm(r.category)) || norm(r.category).includes(norm(c.category)))) { score += 25; why.push('دسته نزدیک'); }
    if (r.region && c.region && norm(c.region) === norm(r.region)) { score += 20; why.push('هم‌منطقه'); }
    if (r.est_value_rials && c.valueRials) {
      const fit = Math.min(r.est_value_rials, c.valueRials) / Math.max(r.est_value_rials, c.valueRials);
      score += Math.round(fit * 20);
      if (fit >= 0.7) why.push('ارزش نزدیک');
      else if (c.valueRials > r.est_value_rials) why.push('ارزش بیشتر؛ مناسب تهاتر چندطرفه یا با مابه‌التفاوت');
    }
    const s = await currentScore(deps, c.partyId);
    if (s?.tier === 'D') continue;
    score += s ? { A: 20, B: 15, C: 8, D: 0 }[s.tier] : 5;
    why.push(s ? `رتبه ${s.tier}` : 'هنوز اعتبارسنجی نشده');
    if (score < 30) continue;
    out.push({ ...c, score, why });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 10);
}
