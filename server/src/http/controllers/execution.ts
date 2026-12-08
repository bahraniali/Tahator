/**
 * Routes for phases 3 and 4: obligations, evidence and review, the inspector's list, disputes and the owner's summary.
 *
 * Rules: evidence and opening a dispute accept party actors too; the domain limits them to their own obligations.
 * Never: decides a rule here.
 */
import { on, b, idParam } from '../router.ts';
import { myInspections, obligationsForCase, obligationsForDeal, reviewObligation, submitEvidence, releaseRetention } from '../../domain/execution/obligations.ts';
import { closeDispute, disputeCandidates, escalate, evidenceBundle, listDisputes, openDispute, recordBreach, resolveDispute, showDispute, type ResolveInput } from '../../domain/disputes/disputes.ts';
import { summary } from '../../domain/reports/reports.ts';
import { exportReport, type ExportKind } from '../../domain/reports/export.ts';
import { getCaseRow } from '../../domain/board/cases.ts';
import { dealOfCase } from '../../domain/deals/deals.ts';
import { caseHealth, confirmReceipt, monthlyReport, reportProgress } from '../../domain/execution/monitoring.ts';

on('obligations.forDeal', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await obligationsForDeal(ctx.deps, ctx.actor, idParam(ctx)));
on('obligations.forCase', { kind: 'staff', perm: 'cases.read' }, async (ctx) => {
  const c = await getCaseRow(ctx.deps, idParam(ctx));
  const d = await dealOfCase(ctx.deps, c.id);
  return { ...(await obligationsForCase(ctx.deps, ctx.actor, c.id)), dealId: d?.id ?? null, dealStatus: d?.status ?? null, stageKey: c.stage_key, health: await caseHealth(ctx.deps, ctx.actor, c.id) };
});
on('obligations.received', { kind: 'party' }, async (ctx) => { await confirmReceipt(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('obligations.progress', { kind: 'auth' }, async (ctx) => ({ id: await reportProgress(ctx.deps, ctx.actor, idParam(ctx), b.num(ctx, 'pct'), b.optStr(ctx, 'note')) }));
on('cases.report', { kind: 'auth' }, async (ctx) => await monthlyReport(ctx.deps, ctx.actor, idParam(ctx), ctx.query.get('month') ?? undefined));
on('obligations.mine', { kind: 'staff', perm: 'obligations.review' }, async (ctx) => await myInspections(ctx.deps, ctx.actor));
on('obligations.evidence', { kind: 'auth' }, async (ctx) => await submitEvidence(ctx.deps, ctx.actor, idParam(ctx), {
  clientKey: b.str(ctx, 'clientKey'), note: b.optStr(ctx, 'note'), documentId: b.optNum(ctx, 'documentId'), lat: b.optNum(ctx, 'lat'), lng: b.optNum(ctx, 'lng'), takenAt: b.optStr(ctx, 'takenAt'),
}));
on('deals.retention', { kind: 'staff', perm: 'ledger.write' }, async (ctx) => ({ releasedRials: await releaseRetention(ctx.deps, ctx.actor, idParam(ctx)) }));
on('obligations.review', { kind: 'staff', perm: 'obligations.review' }, async (ctx) => {
  await reviewObligation(ctx.deps, ctx.actor, idParam(ctx), { decision: b.str(ctx, 'decision') as 'accept', note: b.optStr(ctx, 'note') });
  return { ok: true };
});

on('disputes.open', { kind: 'auth' }, async (ctx) => ({ id: await openDispute(ctx.deps, ctx.actor, idParam(ctx), { summary: b.str(ctx, 'summary'), againstPartyId: b.optNum(ctx, 'againstPartyId'), channel: b.optStr(ctx, 'channel') }) }));
on('disputes.candidates', { kind: 'staff', perm: 'disputes.write' }, async (ctx) => await disputeCandidates(ctx.deps, ctx.actor));
on('disputes.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listDisputes(ctx.deps, ctx.actor, (ctx.query.get('status') as 'open') ?? 'open'));
on('disputes.show', { kind: 'auth' }, async (ctx) => await showDispute(ctx.deps, ctx.actor, idParam(ctx)));
on('disputes.escalate', { kind: 'staff', perm: 'disputes.write' }, async (ctx) => ({ step: await escalate(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'note')) }));
on('disputes.breach', { kind: 'staff', perm: 'disputes.write' }, async (ctx) => ({ step: await recordBreach(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'note')) }));
on('disputes.resolve', { kind: 'staff', perm: 'disputes.write' }, async (ctx) => {
  await resolveDispute(ctx.deps, ctx.actor, idParam(ctx), {
        outcome: b.str(ctx, 'outcome') as ResolveInput['outcome'], note: b.str(ctx, 'note'), faultPartyId: b.optNum(ctx, 'faultPartyId'), newDueDay: b.optStr(ctx, 'newDueDay'),
        correctiveTitle: b.optStr(ctx, 'correctiveTitle'), compensationRials: b.optNum(ctx, 'compensationRials'), replacementPartyId: b.optNum(ctx, 'replacementPartyId'),
      });
  return { ok: true };
});
on('disputes.close', { kind: 'staff', perm: 'disputes.write' }, async (ctx) => { await closeDispute(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('disputes.bundle', { kind: 'staff', perm: 'disputes.write' }, async (ctx) => ({ $raw: { type: 'text/html; charset=utf-8', body: await evidenceBundle(ctx.deps, ctx.actor, idParam(ctx)), filename: `dispute-${idParam(ctx)}.html` } }));

on('reports.export', { kind: 'staff', perm: 'reports.read' }, async (ctx) => {
  const r = await exportReport(ctx.deps, ctx.actor, (ctx.query.get('kind') ?? 'all') as ExportKind);
  return { $raw: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: r.body, filename: r.filename } };
});
on('reports.summary', { kind: 'staff', perm: 'reports.read' }, async (ctx) => await summary(ctx.deps, ctx.actor));
