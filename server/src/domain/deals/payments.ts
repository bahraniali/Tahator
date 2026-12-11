/**
 * How the builder pays in an agreement (decision 0041): a part of a property by its area and price per square metre, as appraised.
 * Cash and any other payment are plain legs from the builder to the supplier (deals.ts addLeg).
 *
 * Rules: the property belongs to the builder of the agreement; the value is area × price per metre, in whole rials; the share is the
 * area's part of the property's area (the whole property when its area is unknown); the appraisal (who, when, price per metre) is kept
 * as the leg's valuation; the property gets a fresh valuation when it has none still valid.
 * Never: pays with someone else's property; takes a price per metre or an area that is not positive.
 */
import { requirePerm, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { addLeg, getDeal, recordValuation } from './deals.ts';
import { validPropertyValuation, valueProperty } from './mandates.ts';
import { isValidRials, FULL_SHARE_BP } from '../../../../shared/money.ts';

export interface PropertyPayment { assetId: number; areaM2: number; pricePerM2Rials: number; appraiser?: string; appraisedOn?: string; dueDay?: string; condition?: string }

/** The builder and the supplier of the deal's agreement. */
export async function sidesOf(deps: Deps, caseId: number): Promise<{ builder: number; supplier: number }> {
  const rows = await deps.db.q.selectFrom('case_parties').select(['party_id', 'side']).where('case_id', '=', caseId).execute();
  const builder = rows.find((r) => r.side === 'builder')?.party_id;
  const supplier = rows.find((r) => r.side === 'supplier')?.party_id;
  ensure(builder && supplier, 'این توافق سازنده و تأمین‌کننده ندارد.', 'form');
  return { builder: builder!, supplier: supplier! };
}

/** Adds a payment with a part of the builder's property. Returns the new leg id. */
export async function addPropertyPayment(deps: Deps, actor: Actor, dealId: number, input: PropertyPayment): Promise<number> {
  requirePerm(actor, 'deals.write');
  ensure(Number.isFinite(input.areaM2) && input.areaM2 > 0, 'متراژ را بنویسید.', 'areaM2');
  ensure(isValidRials(input.pricePerM2Rials) && input.pricePerM2Rials > 0, 'قیمت هر متر را بنویسید.', 'pricePerM2Rials');
  if (input.appraisedOn) ensure(/^\d{4}-\d{2}-\d{2}$/.test(input.appraisedOn), 'تاریخ کارشناسی را درست انتخاب کنید.', 'appraisedOn');
  const d = await getDeal(deps, dealId);
  const { builder, supplier } = await sidesOf(deps, d.case_id);
  const a = await deps.db.q.selectFrom('assets').select(['id', 'title', 'owner_party_id', 'area_m2_x100']).where('id', '=', input.assetId).executeTakeFirst();
  if (!a) throw new NotFound('ملک پیدا نشد.');
  ensure(a.owner_party_id === builder, 'این ملک مال سازندهٔ این توافق نیست.', 'assetId');
  const area100 = Math.round(input.areaM2 * 100);
  if (a.area_m2_x100) ensure(area100 <= a.area_m2_x100, `این ملک ${(a.area_m2_x100 / 100).toLocaleString('fa-IR')} متر است.`, 'areaM2');
  const shareBp = a.area_m2_x100 ? Math.max(1, Math.min(FULL_SHARE_BP, Math.round((area100 * FULL_SHARE_BP) / a.area_m2_x100))) : FULL_SHARE_BP;
  const value = Math.round(input.areaM2 * input.pricePerM2Rials);
  ensure(isValidRials(value), 'ارزش این پرداخت بیش از حد است.', 'pricePerM2Rials');
  const who = input.appraiser?.trim().slice(0, 100);
  const note = `${input.areaM2.toLocaleString('fa-IR')} متر × ${(input.pricePerM2Rials / 10).toLocaleString('fa-IR')} تومان هر متر${who ? `؛ کارشناس: ${who}` : ''}${input.appraisedOn ? `؛ کارشناسی ${input.appraisedOn}` : ''}`;
  if (!(await validPropertyValuation(deps, a.id))) {
    await valueProperty(deps, actor, { subjectType: 'asset', subjectId: a.id, valueRials: a.area_m2_x100 ? Math.round((a.area_m2_x100 / 100) * input.pricePerM2Rials) : value, note });
  }
  const [legId] = await addLeg(deps, actor, dealId, {
    fromPartyId: builder, toPartyId: supplier, kind: 'asset_share', title: `${input.areaM2.toLocaleString('fa-IR')} متر از ${a.title}`,
    assetId: a.id, shareBp, areaM2: input.areaM2, valueRials: value, dueDay: input.dueDay, condition: input.condition,
  });
  await recordValuation(deps, actor, dealId, { subjectType: 'leg', subjectId: legId!, valueRials: value, note });
  return legId!;
}
