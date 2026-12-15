/**
 * The party portal: a builder, supplier, investor or buyer sees only its own cases, obligations, shares, requests and messages,
 * sends evidence for what it must deliver, raises a request, asks for liquidity, and downloads all of its data for free.
 *
 * Rules: every query here filters by the actor's own party id in SQL; another party's case answers «not found» (404), never «forbidden»;
 * the agreement view shows stage names, the legs the party gives or gets, its obligations and the signed contract text;
 * a builder sees the offers sent for its needs and likes or declines each, without the suppliers' names until its brokerage contract is signed;
 * a supplier sees the needs it was asked to price and its own offers only (decision 0037); a referrer sees the parties it introduced and the
 * stage of their agreements, never their terms.
 * The first page leads with one «قدم بعدی شما», chosen here on the server (decision 0048): an amendment to answer, a delivery to prove,
 * a price to give, offers to answer, a contract to read, then what is missing (a project for a builder, a catalog for a supplier, a first request).
 * A party also lists what it added itself (projects, assets, catalog items) with their review state.
 * Never: filters private data only in the page; shows staff notes, scores of others or sealed values.
 */
import { today, type Actor, type Deps } from '../context.ts';
import { Forbidden } from '../../lib/errors.ts';
import { assertCaseVisible, getCaseRow } from '../board/cases.ts';
import { templateDef } from '../board/templates.ts';
import { builderNeeds, supplierRequests } from '../work/needs.ts';
import { dealOfCase } from '../deals/deals.ts';
import { health, obligationsForCase, type ObligationRow } from '../execution/obligations.ts';
import { caseHealth } from '../execution/monitoring.ts';
import { currentScore } from '../qualification/qualification.ts';
import { getParty } from '../parties/parties.ts';
import { mapAsync } from '../../lib/async.ts';
import { sql } from 'kysely';

function requireParty(actor: Actor): number {
  if (actor.kind !== 'party' || !actor.partyId) throw new Forbidden();
  return actor.partyId;
}

export type NextStep =
  | { kind: 'amendment'; caseId: number; title: string }
  | { kind: 'evidence'; caseId: number; title: string; late: boolean }
  | { kind: 'price'; count: number; title: string }
  | { kind: 'offers'; count: number; title: string }
  | { kind: 'contract'; caseId: number; title: string }
  | { kind: 'addProject' } | { kind: 'addCatalog' } | { kind: 'firstRequest' }
  | { kind: 'waiting'; id: number; title: string } | { kind: 'allGood' };

/** The party's roles (builder, supplier…), which decide its menu and its first page. */
export async function partyRoles(deps: Deps, partyId: number): Promise<string[]> {
  return (await deps.db.q.selectFrom('party_roles').select('role').where('party_id', '=', partyId).execute()).map((r) => r.role);
}

/** What the party added itself: projects with their units, other assets, catalog items; each with its review state. */
export async function portalOwn(deps: Deps, actor: Actor) {
  const pid = requireParty(actor);
  const q = deps.db.q;
  return {
    roles: await partyRoles(deps, pid),
    projects: await q.selectFrom('projects as p')
      .select(['p.id', 'p.name', 'p.city', 'p.province', 'p.progress_pct as progressPct', 'p.review_status as reviewStatus', 'p.review_note as reviewNote',
        sql<number>`(SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id)`.as('unitCount')])
      .where('p.builder_party_id', '=', pid).orderBy('p.id', 'desc').execute(),
    assets: await q.selectFrom('assets as a').leftJoin('asset_types as t', 't.id', 'a.type_id')
      .select(['a.id', 'a.title', 't.name as typeName', 't.family', 'a.base_value_rials as baseValueRials', 'a.status', 'a.review_status as reviewStatus', 'a.review_note as reviewNote'])
      .where('a.owner_party_id', '=', pid).where('a.project_id', 'is', null).orderBy('a.id', 'desc').execute(),
    offerings: await q.selectFrom('offerings as o').leftJoin('categories as c', 'c.id', 'o.category_id').leftJoin('categories as g', 'g.id', 'c.parent_id')
      .select(['o.id', 'o.title', 'o.kind', 'o.unit', 'o.cash_price_rials as cashPriceRials', 'o.barter_price_rials as barterPriceRials', 'o.active', 'o.review_status as reviewStatus', 'o.review_note as reviewNote',
        sql<string>`COALESCE(g.name, c.name, o.category)`.as('groupName')])
      .where('o.supplier_party_id', '=', pid).orderBy('o.id', 'desc').execute(),
  };
}

/** The one thing the party should do now, most pressing first. */
async function nextStep(deps: Deps, pid: number, roles: string[], h: { todo: { caseId: number; title: string; health: string; state: string }[]; offers: Awaited<ReturnType<typeof builderNeeds>>; priceRequests: Awaited<ReturnType<typeof supplierRequests>>; requests: { id: number; title: string; status: string }[] }): Promise<NextStep> {
  const q = deps.db.q;
  const amend = await q.selectFrom('contracts as k').innerJoin('deals as d', 'd.id', 'k.deal_id').innerJoin('case_parties as cp', 'cp.case_id', 'd.case_id').innerJoin('cases as c', 'c.id', 'd.case_id')
    .leftJoin('contract_acceptances as ca', (j) => j.onRef('ca.contract_id', '=', 'k.id').on('ca.party_id', '=', pid))
    .select(['d.case_id as caseId', 'c.title']).where('cp.party_id', '=', pid).where('k.status', '=', 'draft').where('k.previous_id', 'is not', null).where('ca.decision', 'is', null)
    .orderBy('k.id').limit(1).executeTakeFirst();
  if (amend) return { kind: 'amendment', caseId: amend.caseId, title: amend.title };
  const due = h.todo.find((t) => t.state === 'rejected' || t.health !== 'green') ?? h.todo[0];
  if (due) return { kind: 'evidence', caseId: due.caseId, title: due.title, late: due.health === 'red' };
  const asked = h.priceRequests.filter((r) => r.open && r.offerId == null);
  if (asked.length) return { kind: 'price', count: asked.length, title: asked[0]!.title };
  const waiting = h.offers.needs.flatMap((n) => n.offers.filter((o) => !o.response).map(() => n.title));
  if (waiting.length) return { kind: 'offers', count: waiting.length, title: waiting[0]! };
  const draft = await q.selectFrom('contracts as k').innerJoin('deals as d', 'd.id', 'k.deal_id').innerJoin('case_parties as cp', 'cp.case_id', 'd.case_id').innerJoin('cases as c', 'c.id', 'd.case_id')
    .select(['d.case_id as caseId', 'c.title']).where('cp.party_id', '=', pid).where('k.status', '=', 'draft').where('k.previous_id', 'is', null).where('c.status', '=', 'active')
    .orderBy('k.id', 'desc').limit(1).executeTakeFirst();
  if (draft) return { kind: 'contract', caseId: draft.caseId, title: draft.title };
  if (roles.includes('builder') && !(await q.selectFrom('projects').select('id').where('builder_party_id', '=', pid).limit(1).executeTakeFirst())) return { kind: 'addProject' };
  if ((roles.includes('supplier') || roles.includes('service_provider')) && !(await q.selectFrom('offerings').select('id').where('supplier_party_id', '=', pid).limit(1).executeTakeFirst())) return { kind: 'addCatalog' };
  if (!h.requests.length) return { kind: 'firstRequest' };
  const open = h.requests.find((r) => r.status === 'new');
  if (open) return { kind: 'waiting', id: open.id, title: open.title };
  return { kind: 'allGood' };
}

/** Everything on the portal's first page. */
export async function portalHome(deps: Deps, actor: Actor) {
  const pid = requireParty(actor);
  const t = today(deps);
  const q = deps.db.q;
  const cases = await q.selectFrom('case_parties as cp').innerJoin('cases as c', 'c.id', 'cp.case_id')
    .select(['c.id', 'c.number', 'c.title', 'c.kind', 'c.stage_key', 'c.template_id', 'c.status', 'c.disputed', 'cp.side'])
    .where('cp.party_id', '=', pid).orderBy('c.id', 'desc').execute();
  const todo = await q.selectFrom('obligations as o').innerJoin('deals as d', 'd.id', 'o.deal_id').innerJoin('cases as c', 'c.id', 'd.case_id')
    .selectAll('o').select(['d.case_id', 'c.number'])
    .where('o.obligor_party_id', '=', pid).where('o.state', 'in', ['open', 'rejected']).where('d.status', '<>', 'cancelled')
    .orderBy('o.due_day').orderBy('o.id').execute() as (ObligationRow & { case_id: number; number: string })[];
  const roles = await partyRoles(deps, pid);
  const offers = await builderNeeds(deps, actor);
  const priceRequests = await supplierRequests(deps, actor);
  const todoRows = todo.map((o) => ({ id: o.id, caseId: o.case_id, caseNumber: o.number, title: o.title, dueDay: o.due_day, state: o.state, paused: !!o.paused, health: health(o, t), evidenceHint: o.evidence_hint }));
  const requests = await q.selectFrom('requests as r')
    .select(['r.id', 'r.direction', 'r.category', 'r.title', 'r.status', 'r.case_id as caseId', 'r.created_at as createdAt',
      sql<number>`(SELECT COUNT(*) FROM needs n WHERE n.request_id = r.id AND n.status <> 'dropped')`.as('itemCount')])
    .where('r.party_id', '=', pid).orderBy('r.id', 'desc').limit(50).execute();
  return {
    roles,
    next: await nextStep(deps, pid, roles, { todo: todoRows, offers, priceRequests, requests }),
    own: await (async () => {
      const [p, o] = await Promise.all([
        q.selectFrom('projects').select(sql<number>`COUNT(*)`.as('n')).where('builder_party_id', '=', pid).executeTakeFirstOrThrow(),
        q.selectFrom('offerings').select(sql<number>`COUNT(*)`.as('n')).where('supplier_party_id', '=', pid).where('active', '=', 1).executeTakeFirstOrThrow(),
      ]);
      return { projects: Number(p.n), offerings: Number(o.n) };
    })(),
    party: await getParty(deps, actor, pid),
    score: await (async () => { const s = await currentScore(deps, pid); return s ? { tier: s.tier, validUntil: s.validUntil } : null; })(),
    cases: (await mapAsync(cases, async (c) => {
          const stages = (await templateDef(deps, c.template_id)).stages;
          const i = stages.findIndex((s) => s.key === c.stage_key);
          return { id: c.id, number: c.number, title: c.title, side: c.side, status: c.status, disputed: !!c.disputed, stageName: stages[i]?.name ?? '', stageIndex: i, stageCount: stages.length };
        })),
    todo: todoRows,
    shares: await q.selectFrom('asset_shares as s').innerJoin('assets as a', 'a.id', 's.asset_id').leftJoin('deals as d', 'd.id', 's.deal_id')
      .select(['s.id', 'a.title as assetTitle', 'a.kind as assetKind', 's.share_bp as shareBp', 's.released_bp as releasedBp', 's.status', 'd.case_id as caseId',
        sql<string | null>`(SELECT status FROM liquidity_requests lr WHERE lr.asset_share_id = s.id AND lr.status IN ('queued', 'offered') LIMIT 1)`.as('liquidityStatus')])
      .where('s.party_id', '=', pid).where('s.status', 'in', ['provisional', 'final', 'blocked']).orderBy('s.id').execute(),
    requests: requests.map((r) => ({ ...r, itemCount: Number(r.itemCount), editable: r.status === 'new' })),
    liquidity: await q.selectFrom('liquidity_requests')
      .select(['id', 'asset_share_id as assetShareId', 'expected_rials as expectedRials', 'method', 'status', 'offer_rials as offerRials', 'created_at as createdAt'])
      .where('party_id', '=', pid).orderBy('id', 'desc').execute(),
    offers,
    priceRequests,
    referrals: await (async () => {
      const ps = await q.selectFrom('parties').select(['id', 'name']).where('referrer_party_id', '=', pid).orderBy('id', 'desc').execute();
      return await mapAsync(ps, async (p) => {
        const cs = await q.selectFrom('case_parties as cp').innerJoin('cases as c', 'c.id', 'cp.case_id').select(['c.number', 'c.stage_key', 'c.status', 'c.template_id'])
          .where('cp.party_id', '=', p.id).orderBy('c.id', 'desc').execute();
        return { id: p.id, name: p.name, requests: await mapAsync(cs, async (c) => {
          const st = (await templateDef(deps, c.template_id)).stages.find((x) => x.key === c.stage_key);
          return { number: c.number, status: c.status, phase: st?.name ?? '' };
        }) };
      });
    })(),
    notifications: await q.selectFrom('notifications')
      .select(['id', 'title', 'body', 'link', 'created_at as createdAt'])
      .where('party_id', '=', pid).orderBy('id', 'desc').limit(20).execute(),
  };
}

/** One case as the party sees it. */
export async function portalCase(deps: Deps, actor: Actor, caseId: number) {
  const pid = requireParty(actor);
  const c = await getCaseRow(deps, caseId);
  await assertCaseVisible(deps, actor, c);
  const q = deps.db.q;
  const stages = (await templateDef(deps, c.template_id)).stages;
  const d = await dealOfCase(deps, c.id);
  const legs = d ? (await q.selectFrom('deal_legs as l').innerJoin('parties as f', 'f.id', 'l.from_party_id').innerJoin('parties as t', 't.id', 'l.to_party_id')
    .select(['l.id', 'l.kind', 'l.title', 'l.value_rials as valueRials', 'l.due_day as dueDay', 'l.share_bp as shareBp', 'f.name as fromName', 't.name as toName', 'l.from_party_id'])
    .where('l.deal_id', '=', d.id).where((e) => e.or([e('l.from_party_id', '=', pid), e('l.to_party_id', '=', pid)]))
    .orderBy('l.id').execute()).map(({ from_party_id, ...l }) => ({ ...l, gives: from_party_id === pid ? 1 : 0 })) : [];
  const contract = d ? await q.selectFrom('contracts')
    .select(['version', 'status', 'sha256', 'body', 'signed_at', 'registration_code'])
    .where('deal_id', '=', d.id).where('status', 'in', ['signed', 'registered']).orderBy('version', 'desc').limit(1).executeTakeFirst() : undefined;
  // the first contract while it is still a draft: the party reads what it will sign (0034)
  const draft = d && !contract ? await q.selectFrom('contracts').select(['version', 'body', 'sha256', 'created_at'])
    .where('deal_id', '=', d.id).where('status', '=', 'draft').where('previous_id', 'is', null).orderBy('version', 'desc').limit(1).executeTakeFirst() : undefined;
  const amend = d ? await q.selectFrom('contracts').select(['id', 'version', 'body', 'sha256', 'amend_reason'])
    .where('deal_id', '=', d.id).where('status', '=', 'draft').where('previous_id', 'is not', null).orderBy('version', 'desc').limit(1).executeTakeFirst() : undefined;
  const myDecision = amend ? await q.selectFrom('contract_acceptances').select(['decision', 'reason']).where('contract_id', '=', amend.id).where('party_id', '=', pid).executeTakeFirst() : undefined;
  return {
    id: c.id, number: c.number, title: c.title, status: c.status, disputed: !!c.disputed,
    amendment: amend ? { id: amend.id, version: amend.version, body: amend.body, sha256: amend.sha256, reason: amend.amend_reason, decision: myDecision?.decision ?? null } : null,
    stages: stages.map((s) => ({ key: s.key, name: s.name })), stageKey: c.stage_key,
    dealStatus: d?.status ?? null,
    legs,
    draft: draft ? { version: draft.version, body: draft.body, sha256: draft.sha256, createdAt: draft.created_at } : null,
    contract: contract ? { version: contract.version, status: contract.status, sha256: contract.sha256, body: contract.body, signedAt: contract.signed_at, registrationCode: contract.registration_code } : null,
    obligations: (await obligationsForCase(deps, actor, c.id)).obligations,
    health: await caseHealth(deps, actor, c.id),
    disputes: await q.selectFrom('disputes')
      .select(['id', 'step', 'step_due_day as stepDueDay', 'status', 'outcome', 'summary'])
      .where('case_id', '=', c.id).where((e) => e.or([e('against_party_id', '=', pid), e('raised_by_party_id', '=', pid)]))
      .orderBy('id', 'desc').execute(),
    events: await q.selectFrom('case_events').select(['text', 'at'])
      .where('case_id', '=', c.id).where('kind', 'in', ['stage', 'contract', 'review', 'close', 'dispute', 'obligations'])
      .orderBy('id', 'desc').limit(30).execute(),
  };
}

/** All of the party's own data as one JSON file (free export, no lock-in). */
export async function portalExport(deps: Deps, actor: Actor) {
  const pid = requireParty(actor);
  const home = await portalHome(deps, actor);
  const cases = (await mapAsync(home.cases, async (c) => await portalCase(deps, actor, c.id)));
  return { exportedAt: new Date(deps.clock()).toISOString(), party: home.party, shares: home.shares, requests: home.requests, liquidity: home.liquidity, notifications: home.notifications, cases, partyId: pid };
}
