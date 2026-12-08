/**
 * The builder's brokerage contract («قرارداد کارگزاری», decision 0033): the builder gives the company the job of finding suppliers
 * for a request, for a fee. Until it is signed, the builder compares quotes without names and no deal is built.
 * Also: a property's valuation that expires (an asset's own, or its project's), which an asset share needs before it goes into a deal.
 *
 * Rules: one contract per top-level request (a child case uses its parent's); the contract is signed on paper and its signature is recorded,
 * with the signed scan (a file of the request) and the day it was signed, by someone other than the person who drafted it (four eyes); a valuation names the day it stops being valid.
 * Never: records a signature without its file and day; lets a deal be built in a barter request without a signed contract; counts a valuation past its day.
 */
import { audit, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound } from '../../lib/errors.ts';
import { caseEvent, getCaseRow, type CaseRow } from '../board/cases.ts';
import { isValidRials } from '../../../../shared/money.ts';
import { idOf } from '../../db/db.ts';

/** The case whose brokerage contract covers this one: the case itself, or its top parent. */
async function rootCase(deps: Deps, c: CaseRow): Promise<CaseRow> {
  let r = c;
  while (r.parent_case_id) r = await getCaseRow(deps, r.parent_case_id);
  return r;
}

/** The brokerage contract that covers a case, if any. */
export async function mandateOf(deps: Deps, caseId: number) {
  const root = await rootCase(deps, await getCaseRow(deps, caseId));
  const m = await deps.db.q.selectFrom('mandates as m').innerJoin('parties as p', 'p.id', 'm.party_id').innerJoin('users as u', 'u.id', 'm.created_by').leftJoin('users as s', 's.id', 'm.signed_by')
    .select(['m.id', 'm.case_id as caseId', 'm.party_id as partyId', 'p.name as partyName', 'm.fee_bp as feeBp', 'm.scope', 'm.status', 'm.created_by as createdBy', 'u.display_name as createdByName',
      's.display_name as signedByName', 'm.signed_at as signedAt', 'm.signed_on as signedOn', 'm.signed_document_id as signedDocumentId'])
    .where('m.case_id', '=', root.id).executeTakeFirst();
  return m ?? null;
}

/** Whether a signed brokerage contract covers the case. */
export async function hasSignedMandate(deps: Deps, caseId: number): Promise<boolean> {
  return (await mandateOf(deps, caseId))?.status === 'signed';
}

/** Refuses to build a deal in a barter request without a signed brokerage contract. */
export async function assertMandate(deps: Deps, c: CaseRow): Promise<void> {
  if (c.kind !== 'barter') return;
  ensure(await hasSignedMandate(deps, c.id), 'قرارداد کارگزاری سازنده هنوز امضا نشده است؛ اول آن را ثبت کنید.', 'form');
}

/** Drafts (or changes the draft of) the brokerage contract of a top-level barter request with its builder. */
export async function draftMandate(deps: Deps, actor: Actor, caseId: number, input: { feeBp: number; scope?: string }): Promise<number> {
  requirePerm(actor, 'deals.write');
  ensure(Number.isInteger(input.feeBp) && input.feeBp >= 0 && input.feeBp <= 2000, 'کارمزد بین ۰ تا ۲۰ درصد است.', 'feeBp');
  return await deps.db.tx(async () => {
    const c = await getCaseRow(deps, caseId);
    ensure(c.kind === 'barter' && !c.parent_case_id, 'قرارداد کارگزاری برای درخواست تهاتر اصلی است.', 'form');
    ensure(c.status === 'active', 'این پرونده بسته است.', 'form');
    const builder = await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', caseId).where('side', '=', 'builder').executeTakeFirst();
    ensure(builder, 'سازندهٔ پرونده مشخص نیست.', 'form');
    const prev = await deps.db.q.selectFrom('mandates').select(['id', 'status']).where('case_id', '=', caseId).executeTakeFirst();
    ensure(!prev || prev.status === 'draft', 'قرارداد کارگزاری امضا شده است و دیگر تغییر نمی‌کند.', 'form');
    const v = { fee_bp: input.feeBp, scope: input.scope?.trim().slice(0, 500) || null, party_id: builder!.party_id, created_by: actor.userId, created_at: nowIso(deps) };
    const id = prev ? prev.id : idOf(await deps.db.q.insertInto('mandates').values({ case_id: caseId, ...v }).executeTakeFirstOrThrow());
    if (prev) await deps.db.q.updateTable('mandates').set(v).where('id', '=', prev.id).execute();
    await audit(deps, actor, 'mandate.draft', 'case', caseId, { feeBp: input.feeBp });
    return id;
  });
}

/** Records that the builder signed the brokerage contract (on paper); a second person, not the drafter. */
export async function signMandate(deps: Deps, actor: Actor, caseId: number, input: { documentId: number; signedOn: string }): Promise<void> {
  requirePerm(actor, 'contracts.write');
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(input.signedOn ?? '') && input.signedOn <= today(deps), 'روز امضا را انتخاب کنید؛ نمی‌تواند بعد از امروز باشد.', 'signedOn');
  ensure(Number.isSafeInteger(input.documentId) && input.documentId > 0, 'فایل قرارداد امضاشده را بگذارید.', 'file');
  await deps.db.tx(async () => {
    const m = await deps.db.q.selectFrom('mandates').select(['id', 'case_id', 'status', 'created_by', 'created_at']).where('case_id', '=', caseId).forUpdate().executeTakeFirst();
    if (!m) throw new NotFound('قرارداد کارگزاری هنوز تنظیم نشده است.');
    ensure(m.status === 'draft', 'این قرارداد قبلاً امضا شده است.', 'form');
    ensure(m.created_by !== actor.userId, 'تنظیم‌کننده امضا را ثبت نمی‌کند؛ نفر دوم لازم است.', 'form');
    ensure(input.signedOn >= m.created_at.slice(0, 10), 'روز امضا نمی‌تواند پیش از تنظیم قرارداد باشد.', 'signedOn');
    const doc = await deps.db.q.selectFrom('documents').select('id').where('id', '=', input.documentId)
      .where('owner_type', '=', 'case').where('owner_id', '=', m.case_id).executeTakeFirst();
    ensure(doc, 'فایل قرارداد امضاشده را بگذارید.', 'file');
    await deps.db.q.updateTable('mandates').set({ status: 'signed', signed_by: actor.userId, signed_at: nowIso(deps), signed_on: input.signedOn, signed_document_id: doc.id }).where('id', '=', m.id).execute();
    await audit(deps, actor, 'mandate.sign', 'case', caseId, { documentId: doc.id, signedOn: input.signedOn });
    await caseEvent(deps, actor, caseId, 'contract', 'امضای سازنده روی قرارداد کارگزاری ثبت شد.');
  });
}

/** An appraiser's valuation of a property or a whole project, valid until a day. */
export async function valueProperty(deps: Deps, actor: Actor, input: { subjectType: 'asset' | 'project'; subjectId: number; valueRials: number; validUntil: string; note?: string }): Promise<number> {
  requirePerm(actor, 'valuation.write');
  ensure(input.subjectType === 'asset' || input.subjectType === 'project', 'ملک یا پروژه را انتخاب کنید.', 'subjectType');
  ensure(isValidRials(input.valueRials) && input.valueRials > 0, 'ارزش را درست وارد کنید.', 'valueRials');
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(input.validUntil ?? '') && input.validUntil > today(deps), 'تاریخ اعتبار کارشناسی باید بعد از امروز باشد.', 'validUntil');
  const exists = input.subjectType === 'asset'
    ? await deps.db.q.selectFrom('assets').select('id').where('id', '=', input.subjectId).executeTakeFirst()
    : await deps.db.q.selectFrom('projects').select('id').where('id', '=', input.subjectId).executeTakeFirst();
  if (!exists) throw new NotFound(input.subjectType === 'asset' ? 'دارایی پیدا نشد.' : 'پروژه پیدا نشد.');
  const id = idOf(await deps.db.q.insertInto('valuations').values({
    subject_type: input.subjectType, subject_id: input.subjectId, method: 'fixed', value_rials: input.valueRials, note: input.note?.trim() || null,
    appraiser_user_id: actor.userId, day: today(deps), valid_until: input.validUntil, created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
  await audit(deps, actor, 'valuation.property', input.subjectType, input.subjectId, { valueRials: input.valueRials, validUntil: input.validUntil });
  return id;
}

/** The newest valuation of a property still valid today: its own, or else its project's. */
export async function validPropertyValuation(deps: Deps, assetId: number) {
  const a = await deps.db.q.selectFrom('assets').select(['id', 'project_id']).where('id', '=', assetId).executeTakeFirst();
  if (!a) return null;
  const t = today(deps);
  const find = (type: 'asset' | 'project', id: number) => deps.db.q.selectFrom('valuations').select(['id', 'value_rials as valueRials', 'valid_until as validUntil', 'subject_type as subjectType'])
    .where('subject_type', '=', type).where('subject_id', '=', id).where('valid_until', '>=', t).orderBy('id', 'desc').limit(1).executeTakeFirst();
  return (await find('asset', a.id)) ?? (a.project_id ? await find('project', a.project_id) : undefined) ?? null;
}

/** The newest property valuation of an asset or project, valid or not (for the project page). */
export async function latestPropertyValuation(deps: Deps, subjectType: 'asset' | 'project', id: number) {
  const v = await deps.db.q.selectFrom('valuations as v').innerJoin('users as u', 'u.id', 'v.appraiser_user_id')
    .select(['v.value_rials as valueRials', 'v.valid_until as validUntil', 'v.day', 'u.display_name as appraiser'])
    .where('v.subject_type', '=', subjectType).where('v.subject_id', '=', id).where('v.valid_until', 'is not', null).orderBy('v.id', 'desc').limit(1).executeTakeFirst();
  return v ? { ...v, valid: v.validUntil! >= today(deps) } : null;
}
