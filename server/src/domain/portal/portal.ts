/**
 * The party portal: a builder, supplier, investor or buyer sees only its own cases, obligations, shares, requests and messages,
 * sends evidence for what it must deliver, raises a request, asks for liquidity, and downloads all of its data for free.
 *
 * Rules: every query here filters by the actor's own party id in SQL; another party's case answers «not found» (404), never «forbidden»;
 * the case view shows stage names (not internal tasks), the legs the party gives or gets, its obligations and the signed contract text;
 * a supplier never sees another supplier's terms in a fractional deal.
 * Never: filters private data only in the page; shows staff notes, scores of others or sealed values.
 */
import { today, type Actor, type Deps } from '../context.ts';
import { Forbidden } from '../../lib/errors.ts';
import { assertCaseVisible, getCaseRow } from '../board/cases.ts';
import { templateDef } from '../board/templates.ts';
import { dealOfCase } from '../deals/deals.ts';
import { health, obligationsForCase, type ObligationRow } from '../execution/obligations.ts';
import { currentScore } from '../qualification/qualification.ts';
import { getParty } from '../parties/parties.ts';
import { mapAsync } from "../../lib/async.ts";

function requireParty(actor: Actor): number {
  if (actor.kind !== 'party' || !actor.partyId) throw new Forbidden();
  return actor.partyId;
}

/** Everything on the portal's first page. */
export async function portalHome(deps: Deps, actor: Actor) {
  const pid = requireParty(actor);
  const t = today(deps);
  const cases = await deps.db.all<{ id: number; number: string; title: string; kind: string; stage_key: string; template_id: number; status: string; disputed: number; side: string }>(
      'SELECT c.id, c.number, c.title, c.kind, c.stage_key, c.template_id, c.status, c.disputed, cp.side FROM case_parties cp JOIN cases c ON c.id = cp.case_id WHERE c.org_id = ? AND cp.party_id = ? ORDER BY c.id DESC', actor.orgId, pid,
    );
  const todo = await deps.db.all<ObligationRow & { case_id: number; number: string }>(
      `SELECT o.*, d.case_id, c.number FROM obligations o JOIN deals d ON d.id = o.deal_id JOIN cases c ON c.id = d.case_id
     WHERE o.org_id = ? AND o.obligor_party_id = ? AND o.state IN ('open', 'rejected') AND d.status <> 'cancelled' ORDER BY o.due_day`, actor.orgId, pid,
    );
  return {
    party: await getParty(deps, actor, pid),
    score: await (async () => { const s = await currentScore(deps, actor.orgId, pid); return s ? { tier: s.tier, validUntil: s.validUntil } : null; })(),
    cases: (await mapAsync(cases, async (c) => {
          const stages = (await templateDef(deps, c.template_id)).stages;
          const i = stages.findIndex((s) => s.key === c.stage_key);
          return { id: c.id, number: c.number, title: c.title, side: c.side, status: c.status, disputed: !!c.disputed, stageName: stages[i]?.name ?? '', stageIndex: i, stageCount: stages.length };
        })),
    todo: todo.map((o) => ({ id: o.id, caseId: o.case_id, caseNumber: o.number, title: o.title, dueDay: o.due_day, state: o.state, paused: !!o.paused, health: health(o, t), evidenceHint: o.evidence_hint })),
    shares: await deps.db.all(
          `SELECT s.id, a.title assetTitle, a.kind assetKind, s.share_bp shareBp, s.released_bp releasedBp, s.status, d.case_id caseId,
         (SELECT status FROM liquidity_requests lr WHERE lr.asset_share_id = s.id AND lr.status IN ('queued', 'offered') LIMIT 1) liquidityStatus
       FROM asset_shares s JOIN assets a ON a.id = s.asset_id LEFT JOIN deals d ON d.id = s.deal_id
       WHERE s.org_id = ? AND s.party_id = ? AND s.status IN ('provisional', 'final', 'blocked') ORDER BY s.id`, actor.orgId, pid),
    requests: await deps.db.all('SELECT id, direction, category, title, status, case_id caseId, created_at createdAt FROM requests WHERE org_id = ? AND party_id = ? ORDER BY id DESC LIMIT 50', actor.orgId, pid),
    rfqs: await deps.db.all(
          `SELECT r.id, r.title, r.need_by_day needByDay, r.status, EXISTS (SELECT 1 FROM quotes q WHERE q.rfq_id = r.id AND q.supplier_party_id = i.supplier_party_id) quoted
       FROM rfq_invites i JOIN rfqs r ON r.id = i.rfq_id WHERE r.org_id = ? AND i.supplier_party_id = ? AND r.status = 'open'`, actor.orgId, pid),
    liquidity: await deps.db.all('SELECT id, asset_share_id assetShareId, expected_rials expectedRials, method, status, offer_rials offerRials, created_at createdAt FROM liquidity_requests WHERE org_id = ? AND party_id = ? ORDER BY id DESC', actor.orgId, pid),
    notifications: await deps.db.all('SELECT id, title, body, link, created_at createdAt FROM notifications WHERE org_id = ? AND party_id = ? ORDER BY id DESC LIMIT 20', actor.orgId, pid),
  };
}

/** One case as the party sees it. */
export async function portalCase(deps: Deps, actor: Actor, caseId: number) {
  const pid = requireParty(actor);
  const c = await getCaseRow(deps, actor.orgId, caseId);
  await assertCaseVisible(deps, actor, c);
  const stages = (await templateDef(deps, c.template_id)).stages;
  const d = await dealOfCase(deps, actor.orgId, c.id);
  const legs = d ? (await deps.db.all(
      `SELECT l.id, l.kind, l.title, l.value_rials valueRials, l.due_day dueDay, l.share_bp shareBp, f.name fromName, t.name toName, l.from_party_id = ? gives
     FROM deal_legs l JOIN parties f ON f.id = l.from_party_id JOIN parties t ON t.id = l.to_party_id WHERE l.deal_id = ? AND (l.from_party_id = ? OR l.to_party_id = ?) ORDER BY l.id`, pid, d.id, pid, pid,
    )) : [];
  const contract = d ? (await deps.db.get<{ version: number; status: string; sha256: string; body: string; signed_at: string | null; registration_code: string | null }>(
      "SELECT version, status, sha256, body, signed_at, registration_code FROM contracts WHERE deal_id = ? AND status IN ('signed', 'registered') ORDER BY version DESC LIMIT 1", d.id)) : undefined;
  return {
    id: c.id, number: c.number, title: c.title, status: c.status, disputed: !!c.disputed,
    stages: stages.map((s) => ({ key: s.key, name: s.name })), stageKey: c.stage_key,
    dealStatus: d?.status ?? null,
    legs,
    contract: contract ? { version: contract.version, status: contract.status, sha256: contract.sha256, body: contract.body, signedAt: contract.signed_at, registrationCode: contract.registration_code } : null,
    obligations: (await obligationsForCase(deps, actor, c.id)).obligations,
    disputes: await deps.db.all("SELECT id, step, step_due_day stepDueDay, status, outcome, summary FROM disputes WHERE case_id = ? AND (against_party_id = ? OR raised_by_party_id = ?) ORDER BY id DESC", c.id, pid, pid),
    events: await deps.db.all("SELECT text, at FROM case_events WHERE case_id = ? AND kind IN ('stage', 'contract', 'review', 'close', 'dispute', 'obligations') ORDER BY id DESC LIMIT 30", c.id),
  };
}

/** All of the party's own data as one JSON file (free export, no lock-in). */
export async function portalExport(deps: Deps, actor: Actor) {
  const pid = requireParty(actor);
  const home = await portalHome(deps, actor);
  const cases = (await mapAsync(home.cases, async (c) => await portalCase(deps, actor, c.id)));
  return { exportedAt: new Date(deps.clock()).toISOString(), party: home.party, shares: home.shares, requests: home.requests, liquidity: home.liquidity, notifications: home.notifications, cases, partyId: pid };
}
