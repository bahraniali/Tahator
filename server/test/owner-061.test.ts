/**
 * The owner's feedback on 0.6.1 (decision 0039): a need picked from the goods-and-services table with its unit and both ways of paying,
 * the three suppliers that fit a need by scope, area and score, the expert recording the parties' own steps, and deleting a need or an
 * agreement for good with only a history line left.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, cast, likedOffer, signedScan, toContract } from './scenario.ts';
import { askForOffers, createNeed, needDetail, recordOffer, suggestSuppliers } from '../src/domain/work/needs.ts';
import { agreementDetail, createAgreement } from '../src/domain/work/agreements.ts';
import { deleteAgreement, deleteNeed, deletedForParty } from '../src/domain/work/deletion.ts';
import { partyScope, setPartyScope } from '../src/domain/parties/scope.ts';
import { draftMandate, signMandate } from '../src/domain/deals/mandates.ts';
import { amendContract, contractsOfDeal, decideAmendment, draftContract, signContract } from '../src/domain/contracts/contracts.ts';
import { addGuarantee, dealOfCase } from '../src/domain/deals/deals.ts';
import { getCaseRow } from '../src/domain/board/cases.ts';
import { setCategoryUnits } from '../src/domain/catalog/categories.ts';
import { dbErrorMessage } from '../src/http/app.ts';
import { scoreParty } from '../src/domain/qualification/qualification.ts';

const REBAR = 11; // آهن‌آلات › میلگرد (migration 0008)
const IRON = 10;
const BEAM = 12; // آهن‌آلات › تیرآهن

test('a need is an item of the table: its title is made from it, its amount is in the item\'s unit, and it may be paid both ways', async () => {
  const c = await cast();
  const d = c.w.deps;
  const id = await createNeed(d, c.broker, { builderPartyId: c.builder, categoryId: REBAR, spec: 'سایز ۱۶', modes: ['cash', 'barter'], qty: '۱۲' });
  const n = (await needDetail(d, c.broker, id)).need;
  assert.equal(n.title, 'میلگرد سایز ۱۶');
  assert.equal(n.mode, 'both');
  assert.equal(n.quantity, '۱۲ تن', 'the amount starts in the item\'s first unit');
  const plain = await createNeed(d, c.broker, { builderPartyId: c.builder, categoryId: REBAR, modes: ['cash'], qty: 500, unit: 'کیلوگرم' });
  assert.equal((await needDetail(d, c.broker, plain)).need.title, 'میلگرد', 'no detail: the item\'s name is the title');
  assert.match((await caught(() => createNeed(d, c.broker, { builderPartyId: c.builder, categoryId: REBAR, modes: [] })))!.message, /نقدی یا تهاتری/);
  assert.match((await caught(() => createNeed(d, c.broker, { builderPartyId: c.builder, categoryId: REBAR, qty: 'زیاد' })))!.message, /عدد/);
  // «سایر»: not in the table, so the name is typed; a group's «سایر» keeps the group
  assert.match((await caught(() => createNeed(d, c.broker, { builderPartyId: c.builder, modes: ['barter'] })))!.message, /سایر/);
  const other = await createNeed(d, c.broker, { builderPartyId: c.builder, title: 'درب ضدحریق', modes: ['barter'], qty: 4, unit: 'عدد' });
  assert.equal((await needDetail(d, c.broker, other)).need.quantity, '۴ عدد');
  const inGroup = await createNeed(d, c.broker, { builderPartyId: c.builder, categoryId: IRON, title: 'قوطی', modes: ['barter'] });
  assert.equal((await needDetail(d, c.broker, inGroup)).need.categoryName, 'آهن‌آلات');
  // the admin reorders units; the first is the default
  await setCategoryUnits(d, c.w.admin, REBAR, ['کیلوگرم', 'تن']);
  const kg = await createNeed(d, c.broker, { builderPartyId: c.builder, categoryId: REBAR, qty: 800 });
  assert.equal((await needDetail(d, c.broker, kg)).need.quantity, '۸۰۰ کیلوگرم');
  assert.equal((await caught(() => setCategoryUnits(d, c.broker, REBAR, ['تن'])))!.name, 'Forbidden');
});

test('«whom to ask» suggests at most three suppliers that work in the item and the project\'s city, the closer and the better scored first', async () => {
  const c = await cast();
  const d = c.w.deps;
  const need = await createNeed(d, c.broker, { builderPartyId: c.builder, projectId: c.project, categoryId: REBAR, modes: ['barter'] });
  const item = await c.w.party(['supplier'], 'میلگرد تهران');
  const item2 = await c.w.party(['supplier'], 'فولاد البرز');
  const group = await c.w.party(['supplier'], 'آهن‌آلات کل');
  const far = await c.w.party(['supplier'], 'میلگرد تبریز');
  const otherItem = await c.w.party(['supplier'], 'تیرآهن فروش');
  const nothing = await c.w.party(['supplier'], 'بی‌حوزه');
  const extra = await c.w.party(['supplier'], 'میلگرد چهارم');
  await setPartyScope(d, c.w.admin, item, { categoryIds: [REBAR], regions: ['تهران'] });
  await setPartyScope(d, c.w.admin, item2, { categoryIds: [REBAR], regions: [] });
  await setPartyScope(d, c.w.admin, group, { categoryIds: [BEAM], regions: ['استان تهران'] });
  await setPartyScope(d, c.w.admin, far, { categoryIds: [REBAR], regions: ['تبریز'] });
  await setPartyScope(d, c.w.admin, otherItem, { categoryIds: [BEAM], regions: [] });
  await setPartyScope(d, c.w.admin, extra, { categoryIds: [REBAR], regions: ['کرج'] });
  await scoreParty(d, c.risk, item2, { axes: { legal: 20, financial: 20, technical: 20, history: 20, project: 20, delivery: 20, capacity: 20 } });
  assert.deepEqual(await partyScope(d, item), { categoryIds: [REBAR], regions: ['تهران'] });
  const s = (await needDetail(d, c.broker, need)).suggested;
  assert.deepEqual(s.map((x) => x.name), ['میلگرد تهران', 'فولاد البرز', 'آهن‌آلات کل'], 'item in the city, item anywhere (scored), another item of the group in the city');
  assert.ok(!s.some((x) => [far, extra, otherItem, nothing].includes(x.id)), 'another city, no scope, and past the first three are left out');
  assert.equal(s[2]!.fit, 'group');
  await setPartyScope(d, c.w.admin, nothing, { categoryIds: [IRON], regions: [] });
  assert.equal((await suggestSuppliers(d, { categoryId: REBAR, limit: 10 })).find((x) => x.id === nothing)?.fit, 'item', 'a whole group covers each of its items');
  assert.deepEqual(s[0]!.reasons.map((r) => r.kind), ['item', 'place']);
  assert.ok(s[1]!.reasons.some((r) => r.kind === 'score'));
  await askForOffers(d, c.broker, need, [item]);
  assert.ok(!(await needDetail(d, c.broker, need)).suggested.some((x) => x.id === item), 'a supplier already asked is not suggested again');
  assert.deepEqual(await suggestSuppliers(d, { categoryId: null }), [], 'a need outside the table gets no suggestion');
  assert.match((await caught(() => setPartyScope(d, c.w.admin, item, { categoryIds: [999999], regions: [] })))!.message, /فهرست/);
  assert.equal((await caught(() => setPartyScope(d, c.inspector1, item, { categoryIds: [REBAR], regions: [] })))!.name, 'Forbidden');
});

test('the expert records the parties\' own steps: the brokerage signature it drafted, both sides\' contract signature, an answer to an amendment', async () => {
  const c = await cast();
  const d = c.w.deps;
  await draftMandate(d, c.broker, c.builder, { side: 'builder', feeBp: 300 });
  assert.equal((await caught(async () => signMandate(d, c.inspector1, c.builder, await signedScan(c, c.builder))))!.name, 'Forbidden');
  await signMandate(d, c.broker, c.builder, await signedScan(c, c.builder));
  await draftMandate(d, c.broker, c.supplier, { side: 'supplier', feeBp: 300 });
  await signMandate(d, c.broker, c.supplier, await signedScan(c, c.supplier));
  const { caseId, dealId } = await toContract(c);
  await addGuarantee(d, c.finance1, dealId, { partyId: c.supplier, kind: 'cheque', amountRials: 30 * B });
  const k = await draftContract(d, c.legal1, dealId);
  assert.match((await caught(() => signContract(d, c.legal1, k)))!.message, /نفر دوم/, 'the drafter of the text still does not record it');
  await signContract(d, c.broker, k);
  assert.equal((await getCaseRow(d, caseId)).stage_key, 'execution');
  const amend = await amendContract(d, c.legal1, k, 'تحویل یک ماه دیرتر');
  assert.match((await caught(() => decideAmendment(d, c.broker, amend, true)))!.message, /کدام طرف/);
  await decideAmendment(d, c.broker, amend, true, undefined, c.builder);
  assert.match((await caught(() => decideAmendment(d, c.broker, amend, true, undefined, c.builder)))!.message, /قبلاً/);
  await decideAmendment(d, c.broker, amend, true, undefined, c.supplier);
  const v = (await contractsOfDeal(d, dealId)).find((x) => x.id === amend)!;
  assert.deepEqual(v.waitingFor, []);
  assert.equal(v.acceptances.length, 2);
  assert.equal((await caught(() => decideAmendment(d, c.inspector1, amend, true, undefined, c.builder)))!.name, 'Forbidden');
});

test('a need or an agreement is deleted for good, and only a line in each party\'s history stays', async () => {
  const c = await cast();
  const d = c.w.deps;
  const { needId, offerId } = await likedOffer(c);
  const caseId = await createAgreement(d, c.broker, { offerIds: [offerId] });
  assert.match((await caught(() => deleteNeed(d, c.broker, needId, 'اشتباه')))!.message, /در توافق/);
  assert.match((await caught(() => deleteAgreement(d, c.broker, caseId, '')))!.message, /چرا/);
  await deleteAgreement(d, c.broker, caseId, 'تکراری ساخته شد');
  assert.equal((await caught(() => getCaseRow(d, caseId)))!.name, 'NotFound');
  assert.equal((await needDetail(d, c.broker, needId)).need.step, 'agree', 'the need is open again with its liked offer');
  await deleteNeed(d, c.broker, needId, 'سازنده خودش خرید');
  assert.equal((await caught(() => needDetail(d, c.broker, needId)))!.name, 'NotFound');
  assert.equal(await d.db.q.selectFrom('offers').select('id').where('need_id', '=', needId).executeTakeFirst(), undefined);
  const lines = await deletedForParty(d, c.broker, c.builder);
  assert.deepEqual(lines.map((l) => l.action), ['need.delete', 'agreement.delete']);
  assert.equal(lines[0]!.reason, 'سازنده خودش خرید');
  assert.ok((await deletedForParty(d, c.broker, c.supplier)).length === 2, 'the supplier\'s history has both lines too');
  // once the contract is signed the agreement is cancelled, never deleted
  const signed = await toContract(c);
  await addGuarantee(d, c.finance1, signed.dealId, { partyId: c.supplier, kind: 'cheque', amountRials: 30 * B });
  await signContract(d, c.legal2, await draftContract(d, c.legal1, signed.dealId));
  assert.match((await caught(() => deleteAgreement(d, c.broker, signed.caseId, 'x')))!.message, /لغو کنید/);
  assert.ok((await agreementDetail(d, c.broker, signed.caseId)).agreement);
  assert.equal((await caught(() => deleteNeed(d, c.inspector1, 1, 'x')))!.name, 'Forbidden');
  assert.ok(await dealOfCase(d, signed.caseId));
});

test('a refusal of the database is told in plain words, never as «unexpected error»', () => {
  assert.match(dbErrorMessage({ code: 'ER_DUP_ENTRY' })!.message, /تکراری/);
  assert.match(dbErrorMessage({ code: 'ER_DATA_TOO_LONG' })!.message, /بلندتر/);
  assert.equal(dbErrorMessage({ code: 'ER_DUP_ENTRY' })!.status, 409);
  assert.equal(dbErrorMessage(new Error('x')), null);
  void recordOffer;
});
