/**
 * Builds realistic work for tests (decision 0037): a builder with a project and a unit, an HVAC supplier, the staff roles, both brokerage
 * contracts, a need with the supplier's offer that the builder liked, and helpers that take the agreement through its lifecycle the way
 * people would.
 *
 * Rules: helpers call the same domain functions the pages call; nothing writes rows directly except where a test says why.
 */
import { FEATURES, setFeatures } from '../src/domain/system/features.ts';
import { today, type Actor } from '../src/domain/context.ts';
import { advanceStage } from '../src/domain/board/cases.ts';
import { createAsset, createProject } from '../src/domain/projects/projects.ts';
import { createOffering } from '../src/domain/catalog/catalog.ts';
import { scoreParty } from '../src/domain/qualification/qualification.ts';
import { world, type World } from './helpers.ts';
import { draftMandate, hasSignedMandate, signMandate, valueProperty } from '../src/domain/deals/mandates.ts';
import { storeDocument } from '../src/domain/documents/documents.ts';
import { createNeed, recordOffer, respondToOffer, type OfferInput } from '../src/domain/work/needs.ts';
import { createAgreement } from '../src/domain/work/agreements.ts';
import { addGuarantee, addLeg, balanceDeal, committeeDecide, dealOfCase, recordValuation } from '../src/domain/deals/deals.ts';
import { draftContract, signContract } from '../src/domain/contracts/contracts.ts';

export const B = 1_000_000_000; // 100 million toman in rials, a readable unit for tests

export interface Cast {
  w: World;
  broker: Actor; risk: Actor; appraiser: Actor; committee: Actor; commercial: Actor; legal1: Actor; legal2: Actor; finance1: Actor; finance2: Actor; inspector1: Actor; inspector2: Actor; admin2: Actor;
  builder: number; supplier: number; project: number; unit: number; pkg: number;
}

export async function cast(): Promise<Cast> {
  const w = await world();
  // the scenarios run every part, including the ones the pilot keeps switched off (0037)
  await setFeatures(w.deps, w.admin, [...FEATURES]);
  const builder = await w.party(['builder'], 'ساختمان‌سازی نارون');
  const supplier = await w.party(['supplier', 'service_provider'], 'تأسیسات پارس');
  const project = await createProject(w.deps, w.admin, { name: 'برج نارون', city: 'تهران', builderPartyId: builder, progressPct: 40, plannedDeliveryDay: '2027-12-20' });
  const unit = await createAsset(w.deps, w.admin, { projectId: project, ownerPartyId: builder, kind: 'unit_under_construction', title: 'واحد ۷', uniqueId: `U-${Math.random()}`, areaM2: 120, floor: 3, baseValueRials: 100 * B });
  const pkg = await createOffering(w.deps, w.admin, {
      supplierPartyId: supplier, category: 'تأسیسات مکانیکی', title: 'موتورخانه و چیلر', kind: 'package',
      lines: [{ lineKind: 'goods', title: 'چیلر و پمپ‌ها', priceRials: 60 * B }, { lineKind: 'service', title: 'نصب و راه‌اندازی', priceRials: 20 * B }],
    });
  const appraiser = await w.staff(['appraiser'], 'ارزیاب');
  // the unit has an appraiser's valuation, so it can go into a deal (0033)
  await valueProperty(w.deps, appraiser, { subjectType: 'asset', subjectId: unit, valueRials: 100 * B, validUntil: '2099-12-29' });
  return {
    w, builder, supplier, project, unit, pkg, appraiser,
    broker: await w.staff(['broker'], 'کارشناس'), risk: await w.staff(['risk'], 'اعتبارسنج'), committee: await w.staff(['committee'], 'کمیته'),
    commercial: await w.staff(['commercial'], 'مدیر بازرگانی'),
    legal1: await w.staff(['legal'], 'حقوقی ۱'), legal2: await w.staff(['legal'], 'حقوقی ۲'), finance1: await w.staff(['finance'], 'مالی ۱'), finance2: await w.staff(['finance'], 'مالی ۲'),
    inspector1: await w.staff(['inspector'], 'ناظر ۱'), inspector2: await w.staff(['inspector'], 'ناظر ۲'), admin2: await w.staff(['admin'], 'مدیر ۲'),
  };
}

/** Moves an agreement to its next stage (the broker presses «مرحله بعد»); returns the new stage key. */
export async function next(c: Cast, caseId: number): Promise<string> {
  return await advanceStage(c.w.deps, c.broker, caseId);
}

/** A party's brokerage contract: drafted by the expert, its signature recorded by legal with the signed scan (0033, 0037). */
export async function mandate(c: Cast, partyId: number, side: 'builder' | 'supplier', feeBp = 300): Promise<void> {
  if (await hasSignedMandate(c.w.deps, partyId)) return;
  await draftMandate(c.w.deps, c.broker, partyId, { side, feeBp });
  await signMandate(c.w.deps, c.legal1, partyId, await signedScan(c, partyId));
}

/** Both brokerage contracts of the cast (builder and supplier). */
export async function mandates(c: Cast, feeBp = 300): Promise<void> {
  await mandate(c, c.builder, 'builder', feeBp);
  await mandate(c, c.supplier, 'supplier', feeBp);
}

/** A party's signed brokerage contract, scanned and attached to the party, with today as the day it was signed. */
export async function signedScan(c: Cast, partyId: number): Promise<{ documentId: number; signedOn: string }> {
  const documentId = await storeDocument(c.w.deps, c.legal1, { type: 'party', id: partyId }, { name: 'mandate.pdf', kind: 'contract', data: Buffer.from('%PDF-1.4 signed mandate') });
  return { documentId, signedOn: today(c.w.deps) };
}

export async function qualify(c: Cast, partyId: number, each = 18): Promise<void> {
  await scoreParty(c.w.deps, c.risk, partyId, { axes: { legal: each, financial: each, technical: each, history: each, project: each, delivery: each, capacity: each } });
}

/** A need of the builder with the supplier's offer that the builder liked (staff recorded both). Returns the need and offer ids. */
export async function likedOffer(c: Cast, offer: Partial<OfferInput> = {}, title = 'موتورخانه'): Promise<{ needId: number; offerId: number }> {
  const needId = await createNeed(c.w.deps, c.broker, { builderPartyId: c.builder, projectId: c.project, title });
  const offerId = await recordOffer(c.w.deps, c.broker, needId, { supplierPartyId: c.supplier, goodsRials: 60 * B, servicesRials: 20 * B, propertyBp: 10000, deliveryDays: 30, source: 'phone', ...offer });
  await respondToOffer(c.w.deps, c.broker, offerId, 'liked', 'تلفنی پسندید');
  return { needId, offerId };
}

/** An agreement in its terms stage, built from a liked offer (goods 60 + services 20 for property): both parties qualified. */
export async function barterCase(c: Cast, offer: Partial<OfferInput> = {}): Promise<number> {
  await qualify(c, c.builder);
  await qualify(c, c.supplier);
  const { offerId } = await likedOffer(c, offer);
  return await createAgreement(c.w.deps, c.broker, { offerIds: [offerId] });
}

/** Drives a barter (HVAC goods and services for 100 % of unit 7 worth 100, so the supplier pays 20 in cash) to the contract stage. */
export async function toContract(c: Cast, opts: { shareBp?: number; unitValue?: number; caseId?: number } = {}): Promise<{ caseId: number; dealId: number }> {
  const { w } = c;
  const caseId = opts.caseId ?? (await barterCase(c));
  await mandates(c);
  const dealId = (await dealOfCase(w.deps, caseId))!.id;
  const [shareLeg] = await addLeg(w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: opts.shareBp ?? 10000, valueRials: opts.unitValue ?? 100 * B });
  await recordValuation(w.deps, c.appraiser, dealId, { subjectType: 'leg', subjectId: shareLeg!, valueRials: opts.unitValue ?? 100 * B });
  await balanceDeal(w.deps, c.broker, dealId);
  await next(c, caseId); // terms → approval (the committee limit is 0: the committee decides)
  await committeeDecide(w.deps, c.committee, dealId, { decision: 'approve' }); // → contract
  return { caseId, dealId };
}

/** Drives the same barter to the execution stage (guarantee, contract drafted and signed by two people). */
export async function toExecution(c: Cast, opts: { shareBp?: number; unitValue?: number; caseId?: number } = {}): Promise<{ caseId: number; dealId: number }> {
  const { w } = c;
  const { caseId, dealId } = await toContract(c, opts);
  await addGuarantee(w.deps, c.finance1, dealId, { partyId: c.supplier, kind: 'cheque', amountRials: 30 * B });
  const k = await draftContract(w.deps, c.legal1, dealId);
  await signContract(w.deps, c.legal2, k); // → execution
  return { caseId, dealId };
}
