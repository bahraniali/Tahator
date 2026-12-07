/**
 * Routes for phase 5 (the party portal) and phase 6 (liquidity, investors, intermediary positions, fractional children, matching).
 *
 * Rules: portal routes take only party actors; the domain filters every row by the actor's own party.
 * Never: decides a rule here.
 */
import { on, b, idParam } from '../router.ts';
import { portalCase, portalExport, portalHome } from '../../domain/portal/portal.ts';
import { createRequest, type Direction } from '../../domain/requests/requests.ts';
import { executeLiquidity, listLiquidity, makeOffer, requestLiquidity, startFullIntermediary } from '../../domain/liquidity/liquidity.ts';
import { closePosition, contribute, investorsOverview, platformGuarantee, setLimit, type Scope } from '../../domain/liquidity/capital.ts';
import { createChildCase } from '../../domain/board/fractional.ts';
import { matchesFor } from '../../domain/requests/matching.ts';

on('portal.home', { kind: 'party' }, async (ctx) => await portalHome(ctx.deps, ctx.actor));
on('portal.case', { kind: 'party' }, async (ctx) => await portalCase(ctx.deps, ctx.actor, idParam(ctx)));
on('portal.request', { kind: 'party' }, async (ctx) => ({
  id: await createRequest(ctx.deps, ctx.actor, { direction: b.str(ctx, 'direction') as Direction, categoryId: b.optNum(ctx, 'categoryId'), category: b.optStr(ctx, 'category'), title: b.str(ctx, 'title'), description: b.optStr(ctx, 'description'), estValueRials: b.optNum(ctx, 'estValueRials'), region: b.optStr(ctx, 'region'), urgency: (b.optStr(ctx, 'urgency') as 'normal') ?? 'normal' }),
}));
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

on('cases.child', { kind: 'staff', perm: 'cases.write' }, async (ctx) => ({ id: await createChildCase(ctx.deps, ctx.actor, idParam(ctx), { supplierPartyId: b.num(ctx, 'supplierPartyId'), title: b.optStr(ctx, 'title') }) }));
on('requests.matches', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await matchesFor(ctx.deps, ctx.actor, idParam(ctx)));
