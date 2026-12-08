/**
 * The party portal: a builder, supplier, investor or buyer sees only its own cases, obligations, shares, requests and messages,
 * sends evidence for what it must deliver, raises a request, asks for liquidity, and downloads all of its data for free.
 *
 * Rules: every query here filters by the actor's own party id in SQL; another party's case answers «not found» (404), never «forbidden»;
 * the case view shows stage names (not internal tasks), the legs the party gives or gets, its obligations and the signed contract text;
 * a supplier never sees another supplier's terms in a fractional deal; the builder compares the quotes for its need cards without the
 * suppliers' names until its mandate is signed (decision 0032); a referrer sees the parties it introduced and the phase of their requests, never their terms.
 * Never: filters private data only in the page; shows staff notes, scores of others or sealed values.
 */
import { today, type Actor, type Deps } from '../context.ts';
import { Forbidden } from '../../lib/errors.ts';
import { assertCaseVisible, caseNeeds, getCaseRow } from '../board/cases.ts';
import type { FlowStep } from '../board/needFlow.ts';
import { phaseOf, templateDef } from '../board/templates.ts';
import { PHASE_LABEL } from '../../../../shared/glossary.ts';
import { dealOfCase } from '../deals/deals.ts';
import { health, obligationsForCase, type ObligationRow } from '../execution/obligations.ts';
import { caseHealth } from '../execution/monitoring.ts';
import { currentScore } from '../qualification/qualification.ts';
import { getParty } from '../parties/parties.ts';
import { hasSignedMandate } from '../deals/mandates.ts';
import { mapAsync } from '../../lib/async.ts';
import { sql } from 'kysely';

function requireParty(actor: Actor): number {
  if (actor.kind !== 'party' || !actor.partyId) throw new Forbidden();
  return actor.partyId;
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
    .orderBy('o.due_day').execute() as (ObligationRow & { case_id: number; number: string })[];
  return {
    party: await getParty(deps, actor, pid),
    score: await (async () => { const s = await currentScore(deps, pid); return s ? { tier: s.tier, validUntil: s.validUntil } : null; })(),
    cases: (await mapAsync(cases, async (c) => {
          const stages = (await templateDef(deps, c.template_id)).stages;
          const i = stages.findIndex((s) => s.key === c.stage_key);
          return { id: c.id, number: c.number, title: c.title, side: c.side, status: c.status, disputed: !!c.disputed, stageName: stages[i]?.name ?? '', stageIndex: i, stageCount: stages.length };
        })),
    todo: todo.map((o) => ({ id: o.id, caseId: o.case_id, caseNumber: o.number, title: o.title, dueDay: o.due_day, state: o.state, paused: !!o.paused, health: health(o, t), evidenceHint: o.evidence_hint })),
    shares: await q.selectFrom('asset_shares as s').innerJoin('assets as a', 'a.id', 's.asset_id').leftJoin('deals as d', 'd.id', 's.deal_id')
      .select(['s.id', 'a.title as assetTitle', 'a.kind as assetKind', 's.share_bp as shareBp', 's.released_bp as releasedBp', 's.status', 'd.case_id as caseId',
        sql<string | null>`(SELECT status FROM liquidity_requests lr WHERE lr.asset_share_id = s.id AND lr.status IN ('queued', 'offered') LIMIT 1)`.as('liquidityStatus')])
      .where('s.party_id', '=', pid).where('s.status', 'in', ['provisional', 'final', 'blocked']).orderBy('s.id').execute(),
    requests: await q.selectFrom('requests')
      .select(['id', 'direction', 'category', 'title', 'status', 'case_id as caseId', 'created_at as createdAt'])
      .where('party_id', '=', pid).orderBy('id', 'desc').limit(50).execute(),
    rfqs: (await q.selectFrom('rfq_invites as i').innerJoin('rfqs as r', 'r.id', 'i.rfq_id')
      .select(['r.id', 'r.title', 'r.need_by_day as needByDay', 'r.status', 'r.mode',
        sql<number>`EXISTS (SELECT 1 FROM quotes q WHERE q.rfq_id = r.id AND q.supplier_party_id = i.supplier_party_id)`.as('quoted')])
      .where('i.supplier_party_id', '=', pid).where('r.status', '=', 'open').execute()).map((r) => ({ ...r, quoted: Number(r.quoted) })),
    liquidity: await q.selectFrom('liquidity_requests')
      .select(['id', 'asset_share_id as assetShareId', 'expected_rials as expectedRials', 'method', 'status', 'offer_rials as offerRials', 'created_at as createdAt'])
      .where('party_id', '=', pid).orderBy('id', 'desc').execute(),
    comparisons: await builderComparisons(deps, pid),
    needs: await builderNeeds(deps, cases.filter((c) => c.side === 'builder' && c.status === 'active').map((c) => c.id)),
    referrals: await (async () => {
      const ps = await q.selectFrom('parties').select(['id', 'name']).where('referrer_party_id', '=', pid).orderBy('id', 'desc').execute();
      return await mapAsync(ps, async (p) => {
        const cs = await q.selectFrom('case_parties as cp').innerJoin('cases as c', 'c.id', 'cp.case_id').select(['c.number', 'c.stage_key', 'c.status', 'c.template_id'])
          .where('cp.party_id', '=', p.id).where('c.parent_case_id', 'is', null).orderBy('c.id', 'desc').execute();
        return { id: p.id, name: p.name, requests: await mapAsync(cs, async (c) => {
          const st = (await templateDef(deps, c.template_id)).stages.find((x) => x.key === c.stage_key);
          return { number: c.number, status: c.status, phase: st ? PHASE_LABEL[phaseOf(st)] : '' };
        }) };
      });
    })(),
    notifications: await q.selectFrom('notifications')
      .select(['id', 'title', 'body', 'link', 'created_at as createdAt'])
      .where('party_id', '=', pid).orderBy('id', 'desc').limit(20).execute(),
  };
}

/** Whether the builder may see who quoted in this case: only once its brokerage contract is signed (decision 0033). */
export async function supplierNamesVisible(deps: Deps, caseId: number): Promise<boolean> {
  return await hasSignedMandate(deps, caseId);
}

/** The quotes for the builder's own need cards side by side: price, days, technical offer, finance's word; suppliers by number only. */
async function builderComparisons(deps: Deps, pid: number) {
  const q = deps.db.q;
  const rfqs = await q.selectFrom('rfqs as r').innerJoin('cases as c', 'c.id', 'r.case_id').leftJoin('case_needs as n', 'n.id', 'r.need_id')
    .select(['r.id', 'r.title', 'r.status', 'r.mode', 'r.case_id as caseId', 'c.number as caseNumber', 'n.title as needTitle', 'r.awarded_quote_id as awardedQuoteId'])
    .where('r.buyer_party_id', '=', pid).where('r.status', '<>', 'cancelled').orderBy('r.id', 'desc').limit(30).execute();
  return await mapAsync(rfqs, async (r) => {
    const named = await supplierNamesVisible(deps, r.caseId);
    const quotes = await q.selectFrom('quotes as x').innerJoin('parties as p', 'p.id', 'x.supplier_party_id')
      .select(['x.id', 'x.supplier_party_id', 'p.name', 'x.goods_rials', 'x.services_rials', 'x.delivery_days', 'x.tech_note', 'x.accepts_barter', 'x.price_review'])
      .where('x.rfq_id', '=', r.id).orderBy('x.id').execute();
    return {
      id: r.id, title: r.title, status: r.status, mode: r.mode, caseNumber: r.caseNumber, needTitle: r.needTitle,
      quotes: await mapAsync(quotes, async (x, i) => ({
        label: named ? x.name : `پیشنهاد ${(i + 1).toLocaleString('fa-IR')}`, totalRials: x.goods_rials + x.services_rials, deliveryDays: x.delivery_days,
        techNote: x.tech_note, acceptsBarter: !!x.accepts_barter, priceReview: x.price_review, tier: (await currentScore(deps, x.supplier_party_id))?.tier ?? null,
        won: r.awardedQuoteId === x.id,
      })),
    };
  });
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

const PORTAL_FLOW_TEXT: Record<FlowStep, string> = {
  rfq: 'کارشناس از تأمین‌کننده‌ها استعلام می‌گیرد.', quotes: 'پیشنهادها می‌رسند و قیمتشان بررسی می‌شود.', winner: 'برنده انتخاب شد؛ قرارداد در راه است.',
  contract: 'قرارداد تنظیم و امضا می‌شود.', delivery: 'تحویل و پایش تعهدها.', done: 'انجام شد.',
};

/** A builder's open need cards on its top-level requests, each with its flowchart step in plain words (no supplier names, 0036). */
async function builderNeeds(deps: Deps, caseIds: number[]) {
  const tops = caseIds.length ? await deps.db.q.selectFrom('cases').select(['id', 'number']).where('id', 'in', caseIds).where('parent_case_id', 'is', null).execute() : [];
  const out: { id: number; caseId: number; caseNumber: string; title: string; flow: { step: FlowStep | null; waitingOn: null; next: string | null } }[] = [];
  for (const c of tops) {
    for (const n of await caseNeeds(deps, c.id)) {
      if (n.status === 'dropped' || !n.flow.step) continue;
      out.push({ id: n.id, caseId: c.id, caseNumber: c.number, title: n.title, flow: { step: n.flow.step, waitingOn: null, next: PORTAL_FLOW_TEXT[n.flow.step] } });
    }
  }
  return out;
}
