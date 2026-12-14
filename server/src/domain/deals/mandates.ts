/**
 * The brokerage contract («قرارداد کارگزاری», decisions 0033, 0037): a party (builder or supplier, owner: «با هر دو») gives the company
 * the job of brokering its barters and purchases for a fee taken after delivery. Until the builder's is signed, the builder sees offers
 * without the suppliers' names; no agreement is signed until every builder and supplier in it has a signed one.
 * Also: a property's valuation that expires (an asset's own, or its project's), which an asset share needs before it goes into a deal;
 * a new valuation is valid for 3 months unless the appraiser names another day.
 *
 * Rules: one live contract per party; it is signed on paper and its signature is recorded with the signed scan (a file of the party)
 * and the day it was signed, by someone other than the person who drafted it (four eyes); a valuation names the day it stops being valid;
 * the fee is posted once per party and agreement (ref fee:<deal>:<party>) when the agreement reaches settlement.
 * Never: records a signature without its file and day; signs an agreement for a party without a signed contract; counts a valuation past its day.
 */
import { audit, canActForParty, nowIso, requirePerm, today, type Actor, type Deps } from '../context.ts';
import { ensure, NotFound, Forbidden } from '../../lib/errors.ts';
import { caseEvent, onEnterStage, type CaseRow } from '../board/cases.ts';
import { applyBp, isValidRials } from '../../../../shared/money.ts';
import { addDays } from '../../../../shared/time.ts';
import { idOf } from '../../db/db.ts';
import { postJournal } from '../ledger/ledger.ts';

export type MandateSide = 'builder' | 'supplier';
export const VALUATION_VALID_DAYS = 90;

/** The live (draft or signed) brokerage contract of a party, if any. */
export async function mandateOfParty(deps: Deps, partyId: number) {
  const m = await deps.db.q.selectFrom('mandates as m').innerJoin('parties as p', 'p.id', 'm.party_id').innerJoin('users as u', 'u.id', 'm.created_by').leftJoin('users as s', 's.id', 'm.signed_by')
    .select(['m.id', 'm.party_id as partyId', 'p.name as partyName', 'm.side', 'm.fee_bp as feeBp', 'm.scope', 'm.status', 'm.created_by as createdBy', 'u.display_name as createdByName',
      's.display_name as signedByName', 'm.signed_at as signedAt', 'm.signed_on as signedOn', 'm.signed_document_id as signedDocumentId'])
    .where('m.party_id', '=', partyId).where('m.status', '<>', 'cancelled').orderBy('m.id', 'desc').limit(1).executeTakeFirst();
  return m ?? null;
}

/** Whether a party has a signed brokerage contract. */
export async function hasSignedMandate(deps: Deps, partyId: number): Promise<boolean> {
  return (await mandateOfParty(deps, partyId))?.status === 'signed';
}

/** The names of the builders and suppliers of an agreement that have no signed brokerage contract yet. */
export async function missingMandates(deps: Deps, caseId: number): Promise<string[]> {
  const ps = await deps.db.q.selectFrom('case_parties as cp').innerJoin('parties as p', 'p.id', 'cp.party_id').select(['p.id', 'p.name'])
    .where('cp.case_id', '=', caseId).where('cp.side', 'in', ['builder', 'supplier']).where('p.is_platform', '=', 0).orderBy('p.id').execute();
  const out: string[] = [];
  for (const p of ps) if (!(await hasSignedMandate(deps, p.id))) out.push(`«${p.name}»`);
  return out;
}

/** Drafts (or changes the draft of) a party's brokerage contract. */
export async function draftMandate(deps: Deps, actor: Actor, partyId: number, input: { side: MandateSide; feeBp: number; scope?: string }): Promise<number> {
  requirePerm(actor, 'deals.write');
  ensure(input.side === 'builder' || input.side === 'supplier', 'سازنده یا تأمین‌کننده؟', 'side');
  ensure(Number.isInteger(input.feeBp) && input.feeBp >= 0 && input.feeBp <= 2000, 'کارمزد بین ۰ تا ۲۰ درصد است.', 'feeBp');
  return await deps.db.tx(async () => {
    const party = await deps.db.q.selectFrom('parties').select(['id', 'is_platform', 'account_owner_user_id']).where('id', '=', partyId).executeTakeFirst();
    if (!party || party.is_platform) throw new NotFound('طرف پیدا نشد.');
    const prev = await mandateOfParty(deps, partyId);
    ensure(!prev || prev.status === 'draft', 'قرارداد کارگزاری این طرف امضا شده است و دیگر تغییر نمی‌کند.', 'form');
    const v = { side: input.side, fee_bp: input.feeBp, scope: input.scope?.trim().slice(0, 500) || null, created_by: actor.userId, created_at: nowIso(deps), owner_user_id: party.account_owner_user_id ?? actor.userId };
    const id = prev ? prev.id : idOf(await deps.db.q.insertInto('mandates').values({ party_id: partyId, ...v }).executeTakeFirstOrThrow());
    if (prev) await deps.db.q.updateTable('mandates').set(v).where('id', '=', prev.id).execute();
    await audit(deps, actor, 'mandate.draft', 'party', partyId, { feeBp: input.feeBp, side: input.side });
    return id;
  });
}

/**
 * Records that the party signed its brokerage contract (on paper, by phone or in person): legal or the expert, with the signed scan.
 * The scan is the proof of the party's signature, so the drafter may record it too (owner, decision 0039).
 */
export async function signMandate(deps: Deps, actor: Actor, partyId: number, input: { documentId: number; signedOn: string }): Promise<void> {
  if (!canActForParty(actor)) throw new Forbidden();
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(input.signedOn ?? '') && input.signedOn <= today(deps), 'روز امضا را انتخاب کنید؛ نمی‌تواند بعد از امروز باشد.', 'signedOn');
  ensure(Number.isSafeInteger(input.documentId) && input.documentId > 0, 'فایل قرارداد امضاشده را بگذارید.', 'file');
  await deps.db.tx(async () => {
    const m = await deps.db.q.selectFrom('mandates').select(['id', 'party_id', 'status', 'created_by', 'created_at']).where('party_id', '=', partyId).where('status', '=', 'draft').forUpdate().executeTakeFirst();
    if (!m) throw new NotFound('قرارداد کارگزاری هنوز تنظیم نشده است.');
    ensure(input.signedOn >= m.created_at.slice(0, 10), 'روز امضا نمی‌تواند پیش از تنظیم قرارداد باشد.', 'signedOn');
    const doc = await deps.db.q.selectFrom('documents').select('id').where('id', '=', input.documentId)
      .where('owner_type', '=', 'party').where('owner_id', '=', partyId).executeTakeFirst();
    ensure(doc, 'فایل قرارداد امضاشده را بگذارید.', 'file');
    await deps.db.q.updateTable('mandates').set({ status: 'signed', signed_by: actor.userId, signed_at: nowIso(deps), signed_on: input.signedOn, signed_document_id: doc.id }).where('id', '=', m.id).execute();
    await audit(deps, actor, 'mandate.sign', 'party', partyId, { documentId: doc.id, signedOn: input.signedOn });
  });
}

/** The company's fee on a delivered agreement: for each party with a signed contract, its fee on what it received. Posted once. */
export async function postBrokerageFees(deps: Deps, actor: Actor | null, c: CaseRow): Promise<number> {
  const d = await deps.db.q.selectFrom('deals').select('id').where('case_id', '=', c.id).where('status', '<>', 'cancelled').orderBy('id', 'desc').limit(1).executeTakeFirst();
  if (!d) return 0;
  let total = 0;
  const parties = await deps.db.q.selectFrom('case_parties').select('party_id').where('case_id', '=', c.id).where('side', 'in', ['builder', 'supplier']).execute();
  for (const { party_id: pid } of parties) {
    const m = await mandateOfParty(deps, pid);
    if (m?.status !== 'signed' || m.feeBp <= 0) continue;
    const got = await deps.db.q.selectFrom('deal_legs').select((eb) => eb.fn.sum<string>('value_rials').as('s')).where('deal_id', '=', d.id).where('to_party_id', '=', pid).executeTakeFirst();
    const fee = applyBp(Number(got?.s ?? 0), m.feeBp);
    if (fee <= 0) continue;
    const ref = `fee:${d.id}:${pid}`;
    if (await deps.db.q.selectFrom('journals').select('id').where('ref', '=', ref).executeTakeFirst()) continue;
    await postJournal(deps, actor, { kind: 'brokerage_fee', memo: `کارمزد کارگزاری توافق ${c.number}`, ref,
      lines: [{ account: `party:${pid}`, amount: -fee }, { account: 'platform:fees', amount: fee }] });
    total += fee;
  }
  if (total) await caseEvent(deps, actor, c.id, 'fee', 'کارمزد کارگزاری پس از تحویل ثبت شد.');
  return total;
}
onEnterStage('settlement', async (deps, actor, c) => { await postBrokerageFees(deps, actor, c); });

/** An appraiser's valuation of a property or a whole project, valid until a day. */
export async function valueProperty(deps: Deps, actor: Actor, input: { subjectType: 'asset' | 'project'; subjectId: number; valueRials: number; validUntil?: string; note?: string }): Promise<number> {
  requirePerm(actor, 'valuation.write');
  ensure(input.subjectType === 'asset' || input.subjectType === 'project', 'ملک یا پروژه را انتخاب کنید.', 'subjectType');
  ensure(isValidRials(input.valueRials) && input.valueRials > 0, 'ارزش را درست وارد کنید.', 'valueRials');
  const validUntil = input.validUntil || addDays(today(deps), VALUATION_VALID_DAYS);
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(validUntil) && validUntil > today(deps), 'تاریخ اعتبار کارشناسی باید بعد از امروز باشد.', 'validUntil');
  const exists = input.subjectType === 'asset'
    ? await deps.db.q.selectFrom('assets').select('id').where('id', '=', input.subjectId).executeTakeFirst()
    : await deps.db.q.selectFrom('projects').select('id').where('id', '=', input.subjectId).executeTakeFirst();
  if (!exists) throw new NotFound(input.subjectType === 'asset' ? 'دارایی پیدا نشد.' : 'پروژه پیدا نشد.');
  const id = idOf(await deps.db.q.insertInto('valuations').values({
    subject_type: input.subjectType, subject_id: input.subjectId, method: 'fixed', value_rials: input.valueRials, note: input.note?.trim() || null,
    appraiser_user_id: actor.userId, day: today(deps), valid_until: validUntil, created_at: nowIso(deps),
  }).executeTakeFirstOrThrow());
  await audit(deps, actor, 'valuation.property', input.subjectType, input.subjectId, { valueRials: input.valueRials, validUntil });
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
    .select(['v.id', 'v.value_rials as valueRials', 'v.valid_until as validUntil', 'v.day', 'u.display_name as appraiser'])
    .where('v.subject_type', '=', subjectType).where('v.subject_id', '=', id).where('v.valid_until', 'is not', null).orderBy('v.id', 'desc').limit(1).executeTakeFirst();
  return v ? { ...v, valid: v.validUntil! >= today(deps) } : null;
}
