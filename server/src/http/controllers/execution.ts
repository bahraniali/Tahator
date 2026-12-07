/**
 * Routes for phases 3 and 4: obligations, evidence and review, the inspector's list, disputes and the owner's summary.
 *
 * Rules: evidence and opening a dispute accept party actors too; the domain limits them to their own obligations.
 * Never: decides a rule here.
 */
import { on, b, idParam } from '../router.ts';
import { myInspections, obligationsForCase, obligationsForDeal, reviewObligation, submitEvidence, releaseRetention } from '../../domain/execution/obligations.ts';
import { closeDispute, escalate, evidenceBundle, listDisputes, openDispute, recordBreach, resolveDispute, showDispute, type ResolveInput } from '../../domain/disputes/disputes.ts';
import { summary } from '../../domain/reports/reports.ts';
import { getCaseRow } from '../../domain/board/cases.ts';
import { dealOfCase } from '../../domain/deals/deals.ts';

on('obligations.forDeal', { kind: 'staff', perm: 'cases.read' }, (ctx) => obligationsForDeal(ctx.deps, ctx.actor, idParam(ctx)));
on('obligations.forCase', { kind: 'staff', perm: 'cases.read' }, (ctx) => {
  const c = getCaseRow(ctx.deps, ctx.actor.orgId, idParam(ctx));
  const d = dealOfCase(ctx.deps, ctx.actor.orgId, c.id);
  return { ...obligationsForCase(ctx.deps, ctx.actor, c.id), dealId: d?.id ?? null, dealStatus: d?.status ?? null, stageKey: c.stage_key };
});
on('obligations.mine', { kind: 'staff', perm: 'obligations.review' }, (ctx) => myInspections(ctx.deps, ctx.actor));
on('obligations.evidence', { kind: 'auth' }, (ctx) => submitEvidence(ctx.deps, ctx.actor, idParam(ctx), {
  clientKey: b.str(ctx, 'clientKey'), note: b.optStr(ctx, 'note'), documentId: b.optNum(ctx, 'documentId'), lat: b.optNum(ctx, 'lat'), lng: b.optNum(ctx, 'lng'), takenAt: b.optStr(ctx, 'takenAt'),
}));
on('deals.retention', { kind: 'staff', perm: 'ledger.write' }, (ctx) => ({ releasedRials: releaseRetention(ctx.deps, ctx.actor, idParam(ctx)) }));
on('obligations.review', { kind: 'staff', perm: 'obligations.review' }, (ctx) => {
  reviewObligation(ctx.deps, ctx.actor, idParam(ctx), { decision: b.str(ctx, 'decision') as 'accept', note: b.optStr(ctx, 'note') });
  return { ok: true };
});

on('disputes.open', { kind: 'auth' }, (ctx) => ({ id: openDispute(ctx.deps, ctx.actor, idParam(ctx), { summary: b.str(ctx, 'summary'), againstPartyId: b.optNum(ctx, 'againstPartyId') }) }));
on('disputes.list', { kind: 'staff', perm: 'cases.read' }, (ctx) => listDisputes(ctx.deps, ctx.actor, (ctx.query.get('status') as 'open') ?? 'open'));
on('disputes.show', { kind: 'auth' }, (ctx) => showDispute(ctx.deps, ctx.actor, idParam(ctx)));
on('disputes.escalate', { kind: 'staff', perm: 'disputes.write' }, (ctx) => ({ step: escalate(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'note')) }));
on('disputes.breach', { kind: 'staff', perm: 'disputes.write' }, (ctx) => ({ step: recordBreach(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'note')) }));
on('disputes.resolve', { kind: 'staff', perm: 'disputes.write' }, (ctx) => {
  resolveDispute(ctx.deps, ctx.actor, idParam(ctx), {
    outcome: b.str(ctx, 'outcome') as ResolveInput['outcome'], note: b.str(ctx, 'note'), faultPartyId: b.optNum(ctx, 'faultPartyId'), newDueDay: b.optStr(ctx, 'newDueDay'),
    correctiveTitle: b.optStr(ctx, 'correctiveTitle'), compensationRials: b.optNum(ctx, 'compensationRials'), replacementPartyId: b.optNum(ctx, 'replacementPartyId'),
  });
  return { ok: true };
});
on('disputes.close', { kind: 'staff', perm: 'disputes.write' }, (ctx) => { closeDispute(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('disputes.bundle', { kind: 'staff', perm: 'disputes.write' }, (ctx) => ({ $raw: { type: 'text/html; charset=utf-8', body: evidenceBundle(ctx.deps, ctx.actor, idParam(ctx)), filename: `dispute-${idParam(ctx)}.html` } }));

on('reports.summary', { kind: 'staff', perm: 'reports.read' }, (ctx) => summary(ctx.deps, ctx.actor));
