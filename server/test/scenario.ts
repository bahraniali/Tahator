/**
 * Builds realistic cases for tests: a builder with a project and a unit, an HVAC supplier with a goods+services package,
 * the staff roles, and helpers that finish a stage's tasks the way people would (with a second person for review tasks).
 *
 * Rules: helpers call the same domain functions the pages call; nothing writes rows directly except where a test says why.
 */
import { FEATURES, setFeatures } from '../src/domain/system/features.ts';
import { today, type Actor } from '../src/domain/context.ts';
import { advanceStage, getCase, setTaskState } from '../src/domain/board/cases.ts';
import { createAsset, createProject } from '../src/domain/projects/projects.ts';
import { createOffering } from '../src/domain/catalog/catalog.ts';
import { scoreParty } from '../src/domain/qualification/qualification.ts';
import { openCase, type OpenCaseInput } from '../src/domain/board/cases.ts';
import { world, type World } from './helpers.ts';
import { draftMandate, mandateOf, signMandate, valueProperty } from '../src/domain/deals/mandates.ts';
import { storeDocument } from '../src/domain/documents/documents.ts';

export const B = 1_000_000_000; // 100 million toman in rials, a readable unit for tests

export interface Cast {
  w: World;
  broker: Actor; risk: Actor; appraiser: Actor; committee: Actor; legal1: Actor; legal2: Actor; finance1: Actor; finance2: Actor; inspector1: Actor; inspector2: Actor; admin2: Actor;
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
  // the unit has an appraiser's valuation valid for a year, so it can go into a deal (0033)
  await valueProperty(w.deps, appraiser, { subjectType: 'asset', subjectId: unit, valueRials: 100 * B, validUntil: '2099-12-29' });
  return {
    w, builder, supplier, project, unit, pkg, appraiser,
    broker: await w.staff(['broker'], 'کارگزار'), risk: await w.staff(['risk'], 'اعتبارسنج'), committee: await w.staff(['committee'], 'کمیته'),
    legal1: await w.staff(['legal'], 'حقوقی ۱'), legal2: await w.staff(['legal'], 'حقوقی ۲'), finance1: await w.staff(['finance'], 'مالی ۱'), finance2: await w.staff(['finance'], 'مالی ۲'),
    inspector1: await w.staff(['inspector'], 'ناظر ۱'), inspector2: await w.staff(['inspector'], 'ناظر ۲'), admin2: await w.staff(['admin'], 'مدیر ۲'),
  };
}

/** Finishes every open mandatory hand task of the current stage with a note (review tasks: admin sends, a second admin approves); `auto` tasks tick themselves. */
export async function finishTasks(c: Cast, caseId: number): Promise<void> {
  const data = await getCase(c.w.deps, c.w.admin, caseId);
  const note = 'انجام شد طبق روال';
  for (const t of data.tasks) {
    if (t.state === 'done' || t.state === 'skipped' || !t.mandatory || t.auto) continue;
    if (t.needsReview) {
      if (t.state !== 'review') await setTaskState(c.w.deps, c.w.admin, t.id, 'review', { note });
      await setTaskState(c.w.deps, c.admin2, t.id, 'done');
    } else await setTaskState(c.w.deps, c.w.admin, t.id, 'done', { note });
  }
}

/** What a request needs to leave «ثبت درخواست»: the project, a chosen expert and one need card. */
export function requestOf(c: Cast, title = 'موتورخانه'): Pick<OpenCaseInput, 'projectId' | 'experts' | 'needs'> {
  return { projectId: c.project, experts: [c.broker.userId], needs: [{ title, mode: 'barter', against: 'own_property' }] };
}

/** Finishes the stage's tasks and moves on; returns the new stage key. */
export async function next(c: Cast, caseId: number): Promise<string> {
  await finishTasks(c, caseId);
  return await advanceStage(c.w.deps, c.broker, caseId);
}

/** The builder's brokerage contract for a barter request: drafted by the expert, its signature recorded by legal (0033). */
export async function mandate(c: Cast, caseId: number, feeBp = 300): Promise<void> {
  if ((await mandateOf(c.w.deps, caseId))?.status === 'signed') return;
  await draftMandate(c.w.deps, c.broker, caseId, { feeBp });
  await signMandate(c.w.deps, c.legal1, caseId, await signedScan(c, caseId));
}

/** The builder's signed brokerage contract, scanned and attached to the request, with today as the day it was signed. */
export async function signedScan(c: Cast, caseId: number): Promise<{ documentId: number; signedOn: string }> {
  const documentId = await storeDocument(c.w.deps, c.legal1, { type: 'case', id: caseId }, { name: 'mandate.pdf', kind: 'contract', data: Buffer.from('%PDF-1.4 signed mandate') });
  return { documentId, signedOn: today(c.w.deps) };
}

/** Takes a new request through the request and assessment phases into the agreement phase (both parties scored, brokerage contract signed). */
export async function toAgreement(c: Cast, caseId: number): Promise<void> {
  if ((await c.w.deps.db.q.selectFrom('cases').select(['kind', 'parent_case_id']).where('id', '=', caseId).executeTakeFirstOrThrow()).kind === 'barter') await mandate(c, caseId);
  await next(c, caseId);
  await qualify(c, c.builder);
  await qualify(c, c.supplier);
  await next(c, caseId);
}

export async function qualify(c: Cast, partyId: number, each = 18): Promise<void> {
  await scoreParty(c.w.deps, c.risk, partyId, { axes: { legal: each, financial: each, technical: each, history: each, project: each, delivery: each, capacity: each } });
}

export async function barterCase(c: Cast, type: 'package' | 'simple' | 'fractional' = 'package'): Promise<number> {
  const id = await openCase(c.w.deps, c.broker, { kind: 'barter', title: 'موتورخانه برج نارون در برابر واحد ۷', barterType: type, parties: [{ partyId: c.builder, side: 'builder' }, { partyId: c.supplier, side: 'supplier' }], ...requestOf(c) });
  await mandate(c, id);
  return id;
}

import { addGuarantee, addLeg, balanceDeal, committeeDecide, createDeal, recordValuation, legsOf } from '../src/domain/deals/deals.ts';
import { draftContract, signContract } from '../src/domain/contracts/contracts.ts';

/** Drives a package barter (HVAC package for 100 % of unit 7 worth 100, so the supplier pays 20 in cash) to the execution stage. */
export async function toExecution(c: Cast, opts: { shareBp?: number; unitValue?: number; caseId?: number } = {}): Promise<{ caseId: number; dealId: number }> {
  const { w } = c;
  const caseId = opts.caseId ?? (await barterCase(c));
  await next(c, caseId); // request → assessment
  await qualify(c, c.builder);
  await qualify(c, c.supplier);
  await next(c, caseId); // assessment → agreement (structuring)
  const dealId = await createDeal(w.deps, c.broker, caseId);
  await addLeg(w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg });
  const [shareLeg] = await addLeg(w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: opts.shareBp ?? 10000, valueRials: opts.unitValue ?? 100 * B });
  await recordValuation(w.deps, c.appraiser, dealId, { subjectType: 'leg', subjectId: shareLeg!, valueRials: opts.unitValue ?? 100 * B });
  await balanceDeal(w.deps, c.broker, dealId);
  await next(c, caseId); // → committee
  await committeeDecide(w.deps, c.committee, dealId, { decision: 'approve' });
  await next(c, caseId); // → contract
  const k = await draftContract(w.deps, c.legal1, dealId);
  await signContract(w.deps, c.legal2, k);
  await addGuarantee(w.deps, c.finance1, dealId, { partyId: c.supplier, kind: 'cheque', amountRials: 30 * B });
  await next(c, caseId); // → execution
  void legsOf;
  return { caseId, dealId };
}
