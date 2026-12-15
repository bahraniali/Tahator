/**
 * Routes for phase 5 (the party portal) and phase 6 (liquidity, investors, intermediary positions, matching).
 *
 * Rules: portal routes take only party actors; the domain filters every row by the actor's own party.
 * Never: decides a rule here.
 */
import { on, b, idParam } from '../router.ts';
import { portalCase, portalExport, portalHome, portalOwn } from '../../domain/portal/portal.ts';
import { reviewQueue, reviewRow, type ReviewKind } from '../../domain/projects/review.ts';
import { createRequestWithItems } from '../../domain/requests/requests.ts';
import { requestInput } from './core.ts';
import { askRequestChange, ownRequest, updateOwnRequest } from '../../domain/requests/ownRequests.ts';
import { executeLiquidity, listLiquidity, makeOffer, requestLiquidity, startFullIntermediary } from '../../domain/liquidity/liquidity.ts';
import { closePosition, contribute, investorsOverview, platformGuarantee, setLimit, type Scope } from '../../domain/liquidity/capital.ts';
import { matchesFor } from '../../domain/requests/matching.ts';

on('portal.home', { kind: 'party' }, async (ctx) => await portalHome(ctx.deps, ctx.actor));
on('portal.own', { kind: 'party' }, async (ctx) => await portalOwn(ctx.deps, ctx.actor));
on('review.queue', { kind: 'staff' }, async (ctx) => await reviewQueue(ctx.deps, ctx.actor));
on('review.decide', { kind: 'staff' }, async (ctx) => {
  await reviewRow(ctx.deps, ctx.actor, String(ctx.params.kind) as ReviewKind, idParam(ctx), b.bool(ctx, 'ok'), b.optStr(ctx, 'note') ?? null);
  return { ok: true };
});
on('portal.case', { kind: 'party' }, async (ctx) => await portalCase(ctx.deps, ctx.actor, idParam(ctx)));
on('portal.request', { kind: 'party' }, async (ctx) => await createRequestWithItems(ctx.deps, ctx.actor, requestInput(ctx)));
on('portal.requestShow', { kind: 'party' }, async (ctx) => await ownRequest(ctx.deps, ctx.actor, idParam(ctx)));
on('portal.requestUpdate', { kind: 'party' }, async (ctx) => {
  const ids = b.arr<Record<string, unknown>>(ctx, 'items').map((i) => (i.needId == null || i.needId === '' ? null : Number(i.needId)));
  const input = requestInput(ctx);
  return await updateOwnRequest(ctx.deps, ctx.actor, idParam(ctx), { ...input, items: (input.items ?? []).map((it, i) => ({ ...it, needId: ids[i] ?? null })) });
});
on('portal.requestChange', { kind: 'party' }, async (ctx) => { await askRequestChange(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'note')); return { ok: true }; });
on('portal.export', { kind: 'party' }, async (ctx) => ({ $raw: { type: 'application/json; charset=utf-8', body: JSON.stringify(await portalExport(ctx.deps, ctx.actor), null, 2), filename: 'my-data.json' } }));

on('liquidity.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listLiquidity(ctx.deps, ctx.actor));
on('liquidity.request', { kind: 'auth' }, async (ctx) => ({ id: await requestLiquidity(ctx.deps, ctx.actor, { shareId: b.num(ctx, 'shareId'), method: b.optStr(ctx, 'method') as 'buyback' | undefined, expectedRials: b.optNum(ctx, 'expectedRials') }) }));
on('liquidity.offer', { kind: 'staff', perm: 'liquidity.write' }, async (ctx) => { await makeOffer(ctx.deps, ctx.actor, idParam(ctx), { method: b.str(ctx, 'method') as 'buyback', offerRials: b.num(ctx, 'offerRials'), buyerPartyId: b.optNum(ctx, 'buyerPartyId') }); return { ok: true }; });
on('liquidity.buyback', { kind: 'staff', perm: 'liquidity.write' }, async (ctx) => { await executeLiquidity(ctx.deps, ctx.actor, idParam(ctx), 'buyback'); return { ok: true }; });
on('liquidity.transfer', { kind: 'staff', perm: 'liquidity.write' }, async (ctx) => { await executeLiquidity(ctx.deps, ctx.actor, idParam(ctx), 'transfer', { builderConsent: b.bool(ctx, 'builderConsent') }); return { ok: true }; });
on('liquidity.intermediary', { kind: 'staff', perm: 'investors.write' }, async (ctx) => ({ positionId: await executeLiquidity(ctx.deps, ctx.actor, idParam(ctx), 'intermediary') }));

on('investors.overview', { kind: 'staff', perm: 'ledger.read' }, async (ctx) => await investorsOverview(ctx.deps, ctx.actor));
on('investors.contribute', { kind: 'staff', perm: 'investors.write' }, async (ctx) => ({ journalId: await contribute(ctx.deps, ctx.actor, idParam(ctx), b.num(ctx, 'amountRials'), b.optStr(ctx, 'note')) }));
on('investors.limits', { kind: 'staff', perm: 'investors.write' }, async (ctx) => { await setLimit(ctx.deps, ctx.actor, b.str(ctx, 'scope') as Scope, b.optNum(ctx, 'refId') ?? 0, b.num(ctx, 'limitRials')); return { ok: true }; });
on('intermediary.guarantee', { kind: 'staff', perm: 'investors.write' }, async (ctx) => ({ positionId: await platformGuarantee(ctx.deps, ctx.actor, idParam(ctx), { supplierPartyId: b.num(ctx, 'supplierPartyId'), amountRials: b.num(ctx, 'amountRials'), feeRials: b.optNum(ctx, 'feeRials') ?? 0 }) }));
on('intermediary.full', { kind: 'staff', perm: 'investors.write' }, async (ctx) => ({
  dealId: await startFullIntermediary(ctx.deps, ctx.actor, idParam(ctx), { supplierPartyId: b.num(ctx, 'supplierPartyId'), builderPartyId: b.num(ctx, 'builderPartyId'), title: b.str(ctx, 'title'), valueRials: b.num(ctx, 'valueRials'), assetId: b.num(ctx, 'assetId'), shareBp: b.num(ctx, 'shareBp'), dueDay: b.optStr(ctx, 'dueDay') }),
}));
on('positions.close', { kind: 'staff', perm: 'investors.write' }, async (ctx) => {
  await closePosition(ctx.deps, ctx.actor, idParam(ctx), { outcome: b.str(ctx, 'outcome') === 'defaulted' ? 'defaulted' : 'closed', proceedsRials: b.optNum(ctx, 'proceedsRials'), lossRials: b.optNum(ctx, 'lossRials'), note: b.optStr(ctx, 'note') });
  return { ok: true };
});

on('requests.matches', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await matchesFor(ctx.deps, ctx.actor, idParam(ctx)));
