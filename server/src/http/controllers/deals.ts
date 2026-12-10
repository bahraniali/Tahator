/**
 * Routes for phase 2: qualification scores, deals and legs, valuations, the committee, guarantees, contracts, the ledger and purchasing.
 *
 * Rules: each handler reads input, calls one domain function with ctx.actor, and shapes the answer.
 * Never: decides a rule here.
 */
import { enabledFeatures, FEATURES, setFeatures } from '../../domain/system/features.ts';
import { on, b, idParam, type Ctx } from '../router.ts';
import { scoreParty, type Axis } from '../../domain/qualification/qualification.ts';
import { addGuarantee, addLeg, balanceDeal, committeeDecide, createDeal, getDealForCase, lockAssets, recordValuation, releaseGuarantee, removeLeg, type GuaranteeKind, type LegKind, type ValuationMethod } from '../../domain/deals/deals.ts';
import { amendContract, builderData, contractsOfDeal, decideAmendment, draftContract, legalReview, listTemplates, previewContract, registerContract, signContract, verifyContract, type ContractChoices } from '../../domain/contracts/contracts.ts';
import { accountsSummary, dealLedger } from '../../domain/ledger/ledger.ts';
import { awardQuote, createRfq, getRfq, reviewQuotePrice, rfqsOfCase, submitQuote, type RfqItemInput } from '../../domain/procurement/procurement.ts';
import { contractLibrary, decideLibrary, proposeClause, proposeTemplate, type ClauseParam } from '../../domain/contracts/library.ts';
import { approveQuoteDiscount, convertQuote, createQuote, decideQuote, getQuote, quoteMenu, quotesOfCase, removeQuoteLine, sendQuote, setQuoteLine, withdrawQuote, type LineInput } from '../../domain/deals/quotes.ts';
import { priceList, setPrice } from '../../domain/catalog/prices.ts';
import { addOption, listOptions, setOptionActive } from '../../domain/catalog/options.ts';
import { addCurrency, listCurrencies, setCurrencyActive, setRate, settleFxLeg } from '../../domain/ledger/currencies.ts';
import { getCaseRow } from '../../domain/board/cases.ts';
import { draftMandate, mandateOf, signMandate, valueProperty } from '../../domain/deals/mandates.ts';
import { committeeLimit, createDealCase, setCommitteeLimit } from '../../domain/deals/dealCases.ts';
import { DomainError } from '../../lib/errors.ts';

on('parties.score', { kind: 'staff', perm: 'qualification.write' }, async (ctx) => ({
  id: await scoreParty(ctx.deps, ctx.actor, idParam(ctx), { axes: (ctx.body.axes ?? {}) as Partial<Record<Axis, number>>, limitRials: b.optNum(ctx, 'limitRials'), note: b.optStr(ctx, 'note'), role: b.optStr(ctx, 'role') === 'supplier' ? 'supplier' : b.optStr(ctx, 'role') === 'builder' ? 'builder' : undefined }),
}));

on('deals.forCase', { kind: 'staff', perm: 'cases.read' }, async (ctx) => {
  const id = idParam(ctx);
  const data = await getDealForCase(ctx.deps, ctx.actor, id);
  const c = await getCaseRow(ctx.deps, id);
  return {
    ...data,
    contracts: data.deal ? (await contractsOfDeal(ctx.deps, data.deal.id)) : [],
    rfqs: c.kind === 'purchase' || c.kind === 'barter' ? await rfqsOfCase(ctx.deps, id) : [],
  };
});
on('deals.create', { kind: 'staff', perm: 'deals.write' }, async (ctx) => ({
  id: await createDeal(ctx.deps, ctx.actor, idParam(ctx), { valuationMethod: b.optStr(ctx, 'valuationMethod') as ValuationMethod | undefined, indexName: b.optStr(ctx, 'indexName'), indexBase: b.optNum(ctx, 'indexBase') }),
}));
on('deals.addLeg', { kind: 'staff', perm: 'deals.write' }, async (ctx) => ({
  ids: await addLeg(ctx.deps, ctx.actor, idParam(ctx), {
        fromPartyId: b.num(ctx, 'fromPartyId'), toPartyId: b.num(ctx, 'toPartyId'), kind: b.optStr(ctx, 'kind') as LegKind | undefined, title: b.optStr(ctx, 'title'),
        offeringId: b.optNum(ctx, 'offeringId'), assetId: b.optNum(ctx, 'assetId'), shareBp: b.optNum(ctx, 'shareBp'), quantity: b.optNum(ctx, 'quantity'), unit: b.optStr(ctx, 'unit'),
        areaM2: b.optNum(ctx, 'areaM2'), valueRials: b.optNum(ctx, 'valueRials'), dueDay: b.optStr(ctx, 'dueDay'), condition: b.optStr(ctx, 'condition'),
        currency: b.optStr(ctx, 'currency'), amountMinor: b.optNum(ctx, 'amountMinor'),
      }),
}));
on('deals.removeLeg', { kind: 'staff', perm: 'deals.write' }, async (ctx) => { await removeLeg(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('deals.balance', { kind: 'staff', perm: 'deals.write' }, async (ctx) => ({ added: await balanceDeal(ctx.deps, ctx.actor, idParam(ctx)) }));
on('deals.valuation', { kind: 'staff', perm: 'valuation.write' }, async (ctx) => ({
  id: await recordValuation(ctx.deps, ctx.actor, idParam(ctx), { subjectType: b.str(ctx, 'subjectType') === 'asset' ? 'asset' : 'leg', subjectId: b.num(ctx, 'subjectId'), valueRials: b.num(ctx, 'valueRials'), note: b.optStr(ctx, 'note') }),
}));
on('deals.committee', { kind: 'staff', perm: 'committee.decide' }, async (ctx) => {
  await committeeDecide(ctx.deps, ctx.actor, idParam(ctx), { decision: b.str(ctx, 'decision') as 'approve', conditions: b.optStr(ctx, 'conditions') });
  return { ok: true };
});
on('deals.lockAssets', { kind: 'staff', perm: 'deals.write' }, async (ctx) => ({ locked: await lockAssets(ctx.deps, ctx.actor, idParam(ctx)) }));
on('deals.guarantee', { kind: 'staff', perm: 'guarantees.write' }, async (ctx) => ({
  id: await addGuarantee(ctx.deps, ctx.actor, idParam(ctx), { partyId: b.num(ctx, 'partyId'), kind: b.str(ctx, 'kind') as GuaranteeKind, amountRials: b.num(ctx, 'amountRials'), dueDay: b.optStr(ctx, 'dueDay'), reference: b.optStr(ctx, 'reference') }),
}));
on('guarantees.release', { kind: 'staff', perm: 'guarantees.write' }, async (ctx) => { await releaseGuarantee(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });

on('contracts.templates', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listTemplates(ctx.deps, ctx.actor));
on('library.show', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await contractLibrary(ctx.deps, ctx.actor));
on('library.template', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => ({ id: await proposeTemplate(ctx.deps, ctx.actor, ctx.params.key ?? '', { name: b.str(ctx, 'name'), body: b.str(ctx, 'body'), note: b.optStr(ctx, 'note') }) }));
const clauseInput = (ctx: Ctx) => ({ title: b.str(ctx, 'title'), body: b.str(ctx, 'body'), params: b.arr<ClauseParam>(ctx, 'params').map((p) => ({ name: String(p?.name ?? ''), label: String(p?.label ?? ''), value: String(p?.value ?? '') })), defaultOn: b.bool(ctx, 'defaultOn'), note: b.optStr(ctx, 'note') });
on('library.clause', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => ({ id: await proposeClause(ctx.deps, ctx.actor, null, clauseInput(ctx)) }));
on('library.clauseVersion', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => ({ id: await proposeClause(ctx.deps, ctx.actor, ctx.params.key ?? '', clauseInput(ctx)) }));
on('library.decide', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => { await decideLibrary(ctx.deps, ctx.actor, ctx.params.kind === 'clause' ? 'clause' : 'template', idParam(ctx), b.bool(ctx, 'approve')); return { ok: true }; });
on('proformas.ofCase', { kind: 'auth' }, async (ctx) => await quotesOfCase(ctx.deps, ctx.actor, idParam(ctx)));
on('proformas.create', { kind: 'staff', perm: 'deals.write' }, async (ctx) => ({ id: await createQuote(ctx.deps, ctx.actor, idParam(ctx), { partyId: b.num(ctx, 'partyId'), priceMode: b.str(ctx, 'priceMode') === 'cash' ? 'cash' : 'barter', validDays: b.optNum(ctx, 'validDays') }) }));
on('proformas.show', { kind: 'auth' }, async (ctx) => await getQuote(ctx.deps, ctx.actor, idParam(ctx)));
on('proformas.menu', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await quoteMenu(ctx.deps, ctx.actor, idParam(ctx)));
on('proformas.line', { kind: 'staff', perm: 'deals.write' }, async (ctx) => {
  const kind = b.str(ctx, 'kind') as LineInput['kind'];
  return { id: await setQuoteLine(ctx.deps, ctx.actor, idParam(ctx), { kind, side: b.str(ctx, 'side') === 'give' ? 'give' : 'take', offeringId: b.optNum(ctx, 'offeringId'), assetId: b.optNum(ctx, 'assetId'), shareBp: b.optNum(ctx, 'shareBp'), qty: b.optNum(ctx, 'qty'), discountBp: b.optNum(ctx, 'discountBp'), amountRials: b.optNum(ctx, 'amountRials'), title: b.optStr(ctx, 'title'), optionIds: b.arr<number>(ctx, 'optionIds').map(Number) }) };
});
on('proformas.removeLine', { kind: 'staff', perm: 'deals.write' }, async (ctx) => { await removeQuoteLine(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('proformas.send', { kind: 'staff', perm: 'deals.write' }, async (ctx) => ({ status: await sendQuote(ctx.deps, ctx.actor, idParam(ctx)) }));
on('proformas.approve', { kind: 'staff', perm: 'prices.write' }, async (ctx) => { await approveQuoteDiscount(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('proformas.withdraw', { kind: 'staff', perm: 'deals.write' }, async (ctx) => { await withdrawQuote(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('proformas.convert', { kind: 'staff', perm: 'deals.write' }, async (ctx) => ({ dealId: await convertQuote(ctx.deps, ctx.actor, idParam(ctx)) }));
on('portal.proformaDecide', { kind: 'party' }, async (ctx) => { await decideQuote(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'accept'), b.optStr(ctx, 'reason')); return { ok: true }; });
on('prices.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await priceList(ctx.deps, ctx.actor));
on('prices.set', { kind: 'staff', perm: 'prices.write' }, async (ctx) => ({
  id: await setPrice(ctx.deps, ctx.actor, idParam(ctx), { cashPriceRials: b.optNum(ctx, 'cashPriceRials') ?? null, barterPriceRials: b.optNum(ctx, 'barterPriceRials') ?? null, maxDiscountBp: b.num(ctx, 'maxDiscountBp'), validFrom: b.optStr(ctx, 'validFrom'), validUntil: b.optStr(ctx, 'validUntil') ?? null, currency: b.optStr(ctx, 'currency') ?? null }),
}));
on('currencies.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listCurrencies(ctx.deps, ctx.actor));
on('currencies.add', { kind: 'staff', perm: 'settings.write' }, async (ctx) => { await addCurrency(ctx.deps, ctx.actor, { code: b.str(ctx, 'code'), name: b.str(ctx, 'name'), symbol: b.optStr(ctx, 'symbol'), decimals: b.optNum(ctx, 'decimals') }); return { ok: true }; });
on('currencies.active', { kind: 'staff', perm: 'settings.write' }, async (ctx) => { await setCurrencyActive(ctx.deps, ctx.actor, ctx.params.code ?? '', b.bool(ctx, 'active')); return { ok: true }; });
on('currencies.rate', { kind: 'staff', perm: 'prices.write' }, async (ctx) => { await setRate(ctx.deps, ctx.actor, ctx.params.code ?? '', b.num(ctx, 'rateRials'), b.optStr(ctx, 'day')); return { ok: true }; });
on('legs.fxSettle', { kind: 'staff', perm: 'ledger.write' }, async (ctx) => ({ diffRials: await settleFxLeg(ctx.deps, ctx.actor, idParam(ctx), b.optNum(ctx, 'rateRials')) }));
on('options.list', { kind: 'staff', perm: 'cases.read' }, async (ctx) => await listOptions(ctx.deps, ctx.actor, idParam(ctx)));
on('options.add', { kind: 'staff', perm: 'catalog.write' }, async (ctx) => ({ id: await addOption(ctx.deps, ctx.actor, idParam(ctx), { groupName: b.str(ctx, 'groupName'), label: b.str(ctx, 'label'), deltaBp: b.optNum(ctx, 'deltaBp') }) }));
on('options.active', { kind: 'staff', perm: 'catalog.write' }, async (ctx) => { await setOptionActive(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'active')); return { ok: true }; });
const choices = (ctx: Ctx): ContractChoices | undefined => (ctx.body.choices && typeof ctx.body.choices === 'object' ? ctx.body.choices as ContractChoices : undefined);
on('contracts.draft', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => ({ id: await draftContract(ctx.deps, ctx.actor, idParam(ctx), choices(ctx)) }));
on('contracts.builder', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => await builderData(ctx.deps, ctx.actor, idParam(ctx)));
on('contracts.preview', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => await previewContract(ctx.deps, ctx.actor, idParam(ctx), choices(ctx)));
on('contracts.legal', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => { await legalReview(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('contracts.verify', { kind: 'public' }, async (ctx) => await verifyContract(ctx.deps, ctx.params.code ?? ''));
on('portal.amendDecide', { kind: 'party' }, async (ctx) => { await decideAmendment(ctx.deps, ctx.actor, idParam(ctx), b.bool(ctx, 'accept'), b.optStr(ctx, 'reason')); return { ok: true }; });
on('contracts.sign', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => { await signContract(ctx.deps, ctx.actor, idParam(ctx)); return { ok: true }; });
on('contracts.register', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => { await registerContract(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'code')); return { ok: true }; });
on('contracts.amend', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => ({ id: await amendContract(ctx.deps, ctx.actor, idParam(ctx), b.str(ctx, 'reason'), choices(ctx)) }));

on('ledger.accounts', { kind: 'staff', perm: 'ledger.read' }, async (ctx) => await accountsSummary(ctx.deps, ctx.actor));
on('ledger.deal', { kind: 'staff', perm: 'ledger.read' }, async (ctx) => await dealLedger(ctx.deps, ctx.actor, idParam(ctx)));

on('rfqs.create', { kind: 'staff', perm: 'procurement.write' }, async (ctx) => ({
  id: await createRfq(ctx.deps, ctx.actor, idParam(ctx), { title: b.str(ctx, 'title'), needId: b.optNum(ctx, 'needId'), needByDay: b.optStr(ctx, 'needByDay'), items: b.arr<RfqItemInput>(ctx, 'items'), supplierPartyIds: b.arr<number>(ctx, 'supplierPartyIds').map(Number) }),
}));
on('rfqs.show', { kind: 'auth' }, async (ctx) => await getRfq(ctx.deps, ctx.actor, idParam(ctx)));
on('rfqs.quote', { kind: 'auth' }, async (ctx) => {
  const deliveryDays = b.num(ctx, 'deliveryDays');
  if (!Number.isFinite(deliveryDays)) throw new DomainError('مدت تحویل را به روز بنویسید.', 'deliveryDays');
  return { id: await submitQuote(ctx.deps, ctx.actor, idParam(ctx), { supplierPartyId: b.optNum(ctx, 'supplierPartyId'), goodsRials: b.num(ctx, 'goodsRials') || 0, servicesRials: b.num(ctx, 'servicesRials') || 0, deliveryDays, notes: b.optStr(ctx, 'notes'), techNote: b.optStr(ctx, 'techNote'), acceptsBarter: b.bool(ctx, 'acceptsBarter') }) };
});
on('rfqs.award', { kind: 'staff', perm: 'procurement.write' }, async (ctx) => ({ dealId: await awardQuote(ctx.deps, ctx.actor, idParam(ctx), b.num(ctx, 'quoteId')) }));
on('cases.dealCase', { kind: 'staff', perm: 'cases.write' }, async (ctx) => {
  const ids = await createDealCase(ctx.deps, ctx.actor, idParam(ctx), { needIds: b.arr<number>(ctx, 'needIds').map(Number), title: b.optStr(ctx, 'title') });
  return { id: ids[0], ids };
});
on('settings.committeeLimit', { kind: 'staff', perm: 'cases.read' }, async (ctx) => ({ limitRials: await committeeLimit(ctx.deps) }));
on('settings.features', { kind: 'staff', perm: 'cases.read' }, async (ctx) => ({ on: await enabledFeatures(ctx.deps), all: FEATURES }));
on('settings.setFeatures', { kind: 'staff', perm: 'settings.write' }, async (ctx) => ({ on: await setFeatures(ctx.deps, ctx.actor, (Array.isArray(ctx.body.on) ? ctx.body.on : []).map(String)) }));
on('settings.setCommitteeLimit', { kind: 'staff', perm: 'settings.write' }, async (ctx) => { await setCommitteeLimit(ctx.deps, ctx.actor, b.num(ctx, 'limitRials')); return { ok: true }; });
on('mandates.show', { kind: 'staff', perm: 'cases.read' }, async (ctx) => ({ mandate: await mandateOf(ctx.deps, idParam(ctx)) }));
on('mandates.draft', { kind: 'staff', perm: 'deals.write' }, async (ctx) => ({ id: await draftMandate(ctx.deps, ctx.actor, idParam(ctx), { feeBp: b.num(ctx, 'feeBp'), scope: b.optStr(ctx, 'scope') }) }));
on('mandates.sign', { kind: 'staff', perm: 'contracts.write' }, async (ctx) => { await signMandate(ctx.deps, ctx.actor, idParam(ctx), { documentId: b.num(ctx, 'documentId'), signedOn: b.str(ctx, 'signedOn') }); return { ok: true }; });
on('valuations.property', { kind: 'staff', perm: 'valuation.write' }, async (ctx) => ({
  id: await valueProperty(ctx.deps, ctx.actor, { subjectType: b.str(ctx, 'subjectType') === 'project' ? 'project' : 'asset', subjectId: b.num(ctx, 'subjectId'), valueRials: b.num(ctx, 'valueRials'), validUntil: b.str(ctx, 'validUntil'), note: b.optStr(ctx, 'note') }),
}));
on('rfqs.reviewPrice', { kind: 'staff', perm: 'prices.write' }, async (ctx) => {
  const v = b.str(ctx, 'verdict');
  await reviewQuotePrice(ctx.deps, ctx.actor, idParam(ctx), { verdict: (v === 'high' || v === 'low' ? v : v === 'fair' ? 'fair' : '') as 'fair', note: b.optStr(ctx, 'note') });
  return { ok: true };
});
