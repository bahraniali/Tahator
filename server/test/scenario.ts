/**
 * Builds realistic cases for tests: a builder with a project and a unit, an HVAC supplier with a goods+services package,
 * the staff roles, and helpers that finish a stage's tasks the way people would (with a second person for review tasks).
 *
 * Rules: helpers call the same domain functions the pages call; nothing writes rows directly except where a test says why.
 */
import type { Actor } from '../src/domain/context.ts';
import { advanceStage, getCase, setTaskState } from '../src/domain/board/cases.ts';
import { createAsset, createProject } from '../src/domain/projects/projects.ts';
import { createOffering } from '../src/domain/catalog/catalog.ts';
import { scoreParty } from '../src/domain/qualification/qualification.ts';
import { openCase } from '../src/domain/board/cases.ts';
import { world, type World } from './helpers.ts';

export const B = 1_000_000_000; // 100 million toman in rials, a readable unit for tests

export interface Cast {
  w: World;
  broker: Actor; risk: Actor; appraiser: Actor; committee: Actor; legal1: Actor; legal2: Actor; finance1: Actor; finance2: Actor; inspector1: Actor; inspector2: Actor; admin2: Actor;
  builder: number; supplier: number; project: number; unit: number; pkg: number;
}

export function cast(): Cast {
  const w = world();
  const builder = w.party(['builder'], 'ساختمان‌سازی نارون');
  const supplier = w.party(['supplier', 'service_provider'], 'تأسیسات پارس');
  const project = createProject(w.deps, w.admin, { name: 'برج نارون', city: 'تهران', builderPartyId: builder, progressPct: 40, plannedDeliveryDay: '2027-12-20' });
  const unit = createAsset(w.deps, w.admin, { projectId: project, ownerPartyId: builder, kind: 'unit_under_construction', title: 'واحد ۷', uniqueId: `U-${Math.random()}`, areaM2: 120, floor: 3, baseValueRials: 100 * B });
  const pkg = createOffering(w.deps, w.admin, {
    supplierPartyId: supplier, category: 'تأسیسات', title: 'موتورخانه و چیلر', kind: 'package',
    lines: [{ lineKind: 'goods', title: 'چیلر و پمپ‌ها', priceRials: 60 * B }, { lineKind: 'service', title: 'نصب و راه‌اندازی', priceRials: 20 * B }],
  });
  return {
    w, builder, supplier, project, unit, pkg,
    broker: w.staff(['broker'], 'کارگزار'), risk: w.staff(['risk'], 'اعتبارسنج'), appraiser: w.staff(['appraiser'], 'ارزیاب'), committee: w.staff(['committee'], 'کمیته'),
    legal1: w.staff(['legal'], 'حقوقی ۱'), legal2: w.staff(['legal'], 'حقوقی ۲'), finance1: w.staff(['finance'], 'مالی ۱'), finance2: w.staff(['finance'], 'مالی ۲'),
    inspector1: w.staff(['inspector'], 'ناظر ۱'), inspector2: w.staff(['inspector'], 'ناظر ۲'), admin2: w.staff(['admin'], 'مدیر ۲'),
  };
}

/** Marks every open mandatory task of the current stage done (review tasks: admin sends, a second admin approves). */
export function finishTasks(c: Cast, caseId: number): void {
  const data = getCase(c.w.deps, c.w.admin, caseId);
  for (const t of data.tasks) {
    if (t.state === 'done' || t.state === 'skipped' || !t.mandatory) continue;
    if (t.needsReview) {
      if (t.state !== 'review') setTaskState(c.w.deps, c.w.admin, t.id, 'review');
      setTaskState(c.w.deps, c.admin2, t.id, 'done');
    } else setTaskState(c.w.deps, c.w.admin, t.id, 'done');
  }
}

/** Finishes the stage's tasks and moves on; returns the new stage key. */
export function next(c: Cast, caseId: number): string {
  finishTasks(c, caseId);
  return advanceStage(c.w.deps, c.broker, caseId);
}

export function qualify(c: Cast, partyId: number, each = 18): void {
  scoreParty(c.w.deps, c.risk, partyId, { axes: { legal: each, financial: each, technical: each, history: each, project: each } });
}

export function barterCase(c: Cast, type: 'package' | 'simple' | 'fractional' = 'package'): number {
  return openCase(c.w.deps, c.broker, { kind: 'barter', title: 'موتورخانه برج نارون در برابر واحد ۷', barterType: type, parties: [{ partyId: c.builder, side: 'builder' }, { partyId: c.supplier, side: 'supplier' }] });
}

import { addGuarantee, addLeg, balanceDeal, committeeDecide, createDeal, recordValuation, legsOf } from '../src/domain/deals/deals.ts';
import { draftContract, signContract } from '../src/domain/contracts/contracts.ts';

/** Drives a package barter (HVAC package for 100 % of unit 7 worth 100, so the supplier pays 20 in cash) to the execution stage. */
export function toExecution(c: Cast, opts: { shareBp?: number; unitValue?: number; caseId?: number } = {}): { caseId: number; dealId: number } {
  const { w } = c;
  const caseId = opts.caseId ?? barterCase(c);
  next(c, caseId); // intake → screening
  qualify(c, c.builder);
  qualify(c, c.supplier);
  next(c, caseId); // screening → qualification is skipped (both already qualified) → structuring
  const dealId = createDeal(w.deps, c.broker, caseId);
  addLeg(w.deps, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, offeringId: c.pkg });
  const [shareLeg] = addLeg(w.deps, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: opts.shareBp ?? 10000, valueRials: opts.unitValue ?? 100 * B });
  recordValuation(w.deps, c.appraiser, dealId, { subjectType: 'leg', subjectId: shareLeg!, valueRials: opts.unitValue ?? 100 * B });
  balanceDeal(w.deps, c.broker, dealId);
  next(c, caseId); // → committee
  committeeDecide(w.deps, c.committee, dealId, { decision: 'approve' });
  next(c, caseId); // → contract
  const k = draftContract(w.deps, c.legal1, dealId);
  signContract(w.deps, c.legal2, k);
  addGuarantee(w.deps, c.finance1, dealId, { partyId: c.supplier, kind: 'cheque', amountRials: 30 * B });
  next(c, caseId); // → execution
  void legsOf;
  return { caseId, dealId };
}
