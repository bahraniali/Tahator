/**
 * Settings → «قراردادها» and «فهرست قیمت»: versioned templates and clauses with four-eyes approval, clauses in the drafted text,
 * and finance's dated price list with a discount cap.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, cast, barterCase, toContract } from './scenario.ts';
import { approvedClauses, contractLibrary, decideLibrary, proposeClause, proposeTemplate } from '../src/domain/contracts/library.ts';
import { draftContract } from '../src/domain/contracts/contracts.ts';
import { dealOfCase } from '../src/domain/deals/deals.ts';
import { priceList, pricesOn, setPrice } from '../src/domain/catalog/prices.ts';

test('the library starts with four templates and the sample clauses; a draft uses the clauses that are on by default', async () => {
  const c = await cast();
  const lib = await contractLibrary(c.w.deps, c.broker);
  assert.deepEqual(lib.templates.map((t) => t.key).sort(), ['barter', 'pre_contract', 'purchase', 'quote']);
  assert.ok(lib.clauses.length >= 9);
  const retention = (await approvedClauses(c.w.deps)).find((x) => x.key === 'retention')!;
  assert.equal(retention.params[0]!.value, '۱۰');
});

test('a template change waits for a second person; the author cannot approve it; an unknown placeholder is refused', async () => {
  const c = await cast();
  assert.equal((await caught(() => proposeTemplate(c.w.deps, c.broker, 'barter', { name: 'x', body: 'y'.repeat(30) })))!.name, 'Forbidden');
  assert.match((await caught(() => proposeTemplate(c.w.deps, c.legal1, 'barter', { name: 'قرارداد تهاتر', body: 'متن با {{unknown_thing}} و بیشتر از بیست حرف' })))!.message, /نمی‌شناسیم/);
  const id = await proposeTemplate(c.w.deps, c.legal1, 'barter', { name: 'قرارداد تهاتر', body: 'قرارداد تازهٔ تهاتر {{case_number}}\n{{legs}}\n{{clause:late_penalty}}' });
  let lib = await contractLibrary(c.w.deps, c.legal2);
  const barter = lib.templates.find((t) => t.key === 'barter')!;
  assert.equal(barter.pending?.id, id);
  assert.equal(barter.current?.version, 1);
  assert.match((await caught(() => decideLibrary(c.w.deps, c.legal1, 'template', id, true)))!.message, /نفر دوم/);
  await decideLibrary(c.w.deps, c.legal2, 'template', id, true);
  lib = await contractLibrary(c.w.deps, c.legal2);
  assert.equal(lib.templates.find((t) => t.key === 'barter')!.current?.version, 2);
  assert.match((await caught(() => decideLibrary(c.w.deps, c.legal2, 'template', id, true)))!.message, /منتظر تأیید نیست/);
});

test('a clause change takes its numbers as parameters; the approved version is what a new draft says', async () => {
  const c = await cast();
  const id = await proposeClause(c.w.deps, c.legal1, 'retention', { title: 'حسن انجام کار', body: 'از ارزش خدمات {{pct}} درصد نگه داشته می‌شود.', params: [{ name: 'pct', label: 'درصد', value: '۵' }], defaultOn: true });
  assert.match((await caught(() => proposeClause(c.w.deps, c.legal1, null, { title: 'بند بی‌عدد', body: 'متنی با {{x}} که مقدار ندارد', params: [], defaultOn: false })))!.message, /مقدار/);
  await decideLibrary(c.w.deps, c.legal2, 'clause', id, true);
  const { dealId } = await toContract(c);
  const k = await draftContract(c.w.deps, c.legal1, dealId);
  const body = (await c.w.deps.db.q.selectFrom('contracts').select('body').where('id', '=', k).executeTakeFirstOrThrow()).body;
  assert.match(body, /ماده — حسن انجام کار: از ارزش خدمات ۵ درصد/);
  assert.match(body, /ماده — حل اختلاف/);
  assert.doesNotMatch(body, /جریمهٔ تأخیر/, 'a clause that is off by default stays out');
  assert.doesNotMatch(body, /\{\{/);
});

test('finance sets dated prices with a discount cap; the newest row in force wins; others cannot set prices', async () => {
  const c = await cast();
  assert.equal((await caught(() => setPrice(c.w.deps, c.broker, c.pkg, { cashPriceRials: 90 * B, maxDiscountBp: 500 })))!.name, 'Forbidden');
  assert.match((await caught(() => setPrice(c.w.deps, c.finance1, c.pkg, { maxDiscountBp: 500 })))!.message, /قیمت نقدی یا تهاتری/);
  assert.match((await caught(() => setPrice(c.w.deps, c.finance1, c.pkg, { cashPriceRials: B, maxDiscountBp: 6000 })))!.message, /سقف تخفیف/);
  await setPrice(c.w.deps, c.finance1, c.pkg, { cashPriceRials: 90 * B, barterPriceRials: 100 * B, maxDiscountBp: 500, validFrom: '2026-01-01' });
  await setPrice(c.w.deps, c.finance1, c.pkg, { cashPriceRials: 95 * B, maxDiscountBp: 300, validFrom: '2026-06-01', validUntil: '2026-06-30' });
  assert.equal((await pricesOn(c.w.deps, [c.pkg], '2026-06-15')).get(c.pkg)!.cashPriceRials, 95 * B);
  assert.equal((await pricesOn(c.w.deps, [c.pkg], '2026-07-01')).get(c.pkg)!.cashPriceRials, 90 * B);
  assert.equal((await pricesOn(c.w.deps, [c.pkg], '2025-12-31')).size, 0);
  const list = await priceList(c.w.deps, c.broker);
  assert.equal(list.find((i) => i.id === c.pkg)!.history.length, 2);
});

test('the builder: chosen clauses with their numbers, a special clause needs legal review by a second person, and a public code checks the text', async () => {
  const c = await cast();
  const d = c.w.deps;
  const { builderData, legalReview, previewContract, signContract, verifyContract } = await import('../src/domain/contracts/contracts.ts');
  const { dealId } = await toContract(c);
  const b = await builderData(d, c.legal1, dealId);
  assert.equal(b.defaultTemplate, 'barter');
  assert.ok(b.templates.some((t) => t.key === 'pre_contract'));
  assert.match((await caught(() => previewContract(d, c.legal1, dealId, { clauses: [{ key: 'no_such' }] })))!.message, /کتابخانه/);
  const choices = { clauses: [{ key: 'retention', values: { pct: '۵' } }, { key: 'late_penalty' }], custom: [{ title: 'تحویل کلید', body: 'کلید واحد پس از تسویه تحویل می‌شود.' }], startDay: '2027-01-01', endDay: '2027-12-30', place: 'تهران' };
  const p = await previewContract(d, c.legal1, dealId, choices);
  assert.ok(p.needsLegal);
  assert.match(p.body, /ماده — حسن انجام کار: از ارزش خدمات، ۵ درصد/);
  assert.match(p.body, /ماده ویژه — تحویل کلید/);
  assert.match(p.body, /محل اجرا: تهران/);
  assert.doesNotMatch(p.body, /حل اختلاف/, 'only the chosen clauses');
  const k = await draftContract(d, c.legal1, dealId, choices);
  assert.match((await caught(() => signContract(d, c.legal2, k)))!.message, /بازبینی حقوقی/);
  assert.match((await caught(() => legalReview(d, c.legal1, k)))!.message, /نفر دوم/);
  await legalReview(d, c.legal2, k);
  await signContract(d, c.legal2, k);
  const row = await d.db.q.selectFrom('contracts').select(['verify_code', 'sha256', 'body']).where('id', '=', k).executeTakeFirstOrThrow();
  assert.match(row.body, new RegExp(row.verify_code!));
  const v = await verifyContract(d, row.verify_code!.toLowerCase());
  assert.equal(v.sha256, row.sha256);
  assert.equal(v.status, 'signed');
  assert.ok(!('body' in v) && !JSON.stringify(v).includes('نارون'), 'no names or text in the public answer');
  assert.equal((await caught(() => verifyContract(d, 'AAAAAAAAAAAA')))!.name, 'NotFound');
  // «مثل قرارداد قبلی»: another case with the same builder offers these choices
  const case2 = await barterCase(c);
  const deal2 = (await dealOfCase(d, case2))!.id;
  const b2 = await builderData(d, c.legal1, deal2);
  assert.equal(b2.previous[0]?.id, k);
  assert.equal(b2.previous[0]?.choices.custom?.[0]?.title, 'تحویل کلید');
});
