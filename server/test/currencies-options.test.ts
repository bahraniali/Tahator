/**
 * Currencies with finance's rate of the day (booked amounts keep currency, amount and rate; settlement posts the difference),
 * and menu item options that move the quoted price.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { B, cast, next, qualify, barterCase, toAgreement } from './scenario.ts';
import { addCurrency, convert, listCurrencies, rateOn, setCurrencyActive, setRate, settleFxLeg, toRials } from '../src/domain/ledger/currencies.ts';
import { addLeg, balanceDeal, committeeDecide, createDeal, recordValuation } from '../src/domain/deals/deals.ts';
import { pricesOn, setPrice } from '../src/domain/catalog/prices.ts';
import { addOption, listOptions, setOptionActive } from '../src/domain/catalog/options.ts';
import { dealBalances } from '../src/domain/ledger/ledger.ts';

test('a currency is off until switched on; only finance enters rates; the newest rate on or before a day wins', async () => {
  const c = await cast();
  const d = c.w.deps;
  assert.match((await caught(() => convert(d, 'USD', 100)))!.message, /روشن نیست/);
  assert.equal((await caught(() => setCurrencyActive(d, c.broker, 'USD', true)))!.name, 'Forbidden');
  await setCurrencyActive(d, c.w.admin, 'USD', true);
  assert.match((await caught(() => convert(d, 'USD', 100)))!.message, /نرخ امروز/);
  assert.equal((await caught(() => setRate(d, c.broker, 'USD', 600_000)))!.name, 'Forbidden');
  assert.match((await caught(() => setRate(d, c.finance1, 'USD', 600_000, '2999-01-01')))!.message, /گذشته/);
  await setRate(d, c.finance1, 'USD', 500_000, '2020-01-01');
  await setRate(d, c.finance1, 'USD', 600_000);
  assert.equal(await rateOn(d, 'USD', '2021-01-01'), 500_000);
  assert.equal(await rateOn(d, 'USD'), 600_000);
  assert.equal(await rateOn(d, 'USD', '2019-01-01'), null);
  assert.equal((await convert(d, 'USD', 12_345)).rials, toRials(12_345, 600_000, 2));
  assert.equal(toRials(12_345, 600_000, 2), 74_070_000);
  await addCurrency(d, c.w.admin, { code: 'GBP', name: 'پوند', decimals: 2 });
  assert.match((await caught(() => addCurrency(d, c.w.admin, { code: 'GBP', name: 'پوند' })))!.message, /هست|تکراری|قبل/);
  const list = await listCurrencies(d, c.broker);
  assert.equal(list.find((x) => x.code === 'USD')!.rates[0]!.rateRials, 600_000);
  assert.equal(list.find((x) => x.code === 'GBP')!.active, false);
});

test('a price in dollars is turned into rials with the day’s rate and skipped without one', async () => {
  const c = await cast();
  const d = c.w.deps;
  await setCurrencyActive(d, c.w.admin, 'USD', true);
  await setPrice(d, c.finance1, c.pkg, { currency: 'USD', cashPriceRials: 100_00, barterPriceRials: 120_00, maxDiscountBp: 0, validFrom: '2020-01-01' });
  assert.equal((await pricesOn(d, [c.pkg])).size, 0, 'no rate yet');
  await setRate(d, c.finance1, 'USD', 700_000);
  const p = (await pricesOn(d, [c.pkg])).get(c.pkg)!;
  assert.equal(p.cashPriceRials, 70_000_000);
  assert.equal(p.barterPriceRials, 84_000_000);
  assert.equal(p.currency, 'USD');
});

test('a leg in dollars keeps its rate; settlement posts the difference once and the journal sums to zero', async () => {
  const c = await cast();
  const d = c.w.deps;
  await setCurrencyActive(d, c.w.admin, 'USD', true);
  await setRate(d, c.finance1, 'USD', 600_000);
  const caseId = await barterCase(c);
  await next(c, caseId);
  await qualify(c, c.builder);
  await qualify(c, c.supplier);
  await next(c, caseId);
  const dealId = await createDeal(d, c.broker, caseId);
  const [fx] = await addLeg(d, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, kind: 'goods', title: 'چیلر وارداتی', currency: 'USD', amountMinor: 10_000_00 });
  const row = await d.db.q.selectFrom('deal_legs').select(['value_rials', 'currency', 'amount_minor', 'rate_rials']).where('id', '=', fx!).executeTakeFirstOrThrow();
  assert.deepEqual(row, { value_rials: 6_000_000_000, currency: 'USD', amount_minor: 10_000_00, rate_rials: 600_000 });
  assert.match((await caught(() => settleFxLeg(d, c.finance1, fx!, 650_000)))!.message, /بعد از تأیید/);
  const [share] = await addLeg(d, c.broker, dealId, { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share', assetId: c.unit, shareBp: 10000, valueRials: 100 * B });
  await recordValuation(d, c.appraiser, dealId, { subjectType: 'leg', subjectId: share!, valueRials: 100 * B });
  await balanceDeal(d, c.broker, dealId);
  await next(c, caseId);
  await committeeDecide(d, c.committee, dealId, { decision: 'approve' });
  assert.equal((await caught(() => settleFxLeg(d, c.broker, fx!, 650_000)))!.name, 'Forbidden');
  const before = await dealBalances(d, dealId);
  const diff = await settleFxLeg(d, c.finance1, fx!, 650_000);
  assert.equal(diff, 500_000_000);
  assert.match((await caught(() => settleFxLeg(d, c.finance1, fx!, 650_000)))!.message, /قبلاً/);
  const j = await d.db.q.selectFrom('journals').select('id').where('ref', '=', `fx:leg:${fx}`).execute();
  assert.equal(j.length, 1);
  const after = await dealBalances(d, dealId);
  const delta = (acc: string) => (after.find((x) => x.account === acc)?.rials ?? 0) - (before.find((x) => x.account === acc)?.rials ?? 0);
  assert.equal(delta(`party:${c.supplier}`), 500_000_000);
  assert.equal(delta(`party:${c.builder}`), -500_000_000);
});

test('menu options move the quoted price, one per group; the same item with other options is another line', async () => {
  const c = await cast();
  const d = c.w.deps;
  const { createQuote, getQuote, quoteMenu, setQuoteLine, sendQuote } = await import('../src/domain/deals/quotes.ts');
  assert.equal((await caught(() => addOption(d, c.finance1, c.pkg, { groupName: 'رنگ', label: 'سفید' })))!.name, 'Forbidden');
  const white = await addOption(d, c.w.admin, c.pkg, { groupName: 'رنگ', label: 'سفید' });
  const black = await addOption(d, c.w.admin, c.pkg, { groupName: 'رنگ', label: 'مشکی', deltaBp: 1000 });
  const big = await addOption(d, c.w.admin, c.pkg, { groupName: 'ظرفیت', label: '۲۰ تن', deltaBp: 2500 });
  const off = await addOption(d, c.w.admin, c.pkg, { groupName: 'رنگ', label: 'طلایی', deltaBp: 5000 });
  await setOptionActive(d, c.w.admin, off, false);
  assert.equal((await listOptions(d, c.broker, c.pkg)).length, 4);
  await setPrice(d, c.finance1, c.pkg, { barterPriceRials: 80 * B, maxDiscountBp: 0 });
  const caseId = await barterCase(c);
  await toAgreement(c, caseId);
  const qid = await createQuote(d, c.broker, caseId, { partyId: c.builder });
  const menu = await quoteMenu(d, c.broker, qid);
  assert.equal(menu.items.find((i) => i.id === c.pkg)!.options.length, 3);
  assert.ok(!menu.items.find((i) => i.id === c.pkg)!.options.some((o) => o.id === off), 'an option switched off is not offered');
  assert.match((await caught(() => setQuoteLine(d, c.broker, qid, { kind: 'offering', offeringId: c.pkg, qty: 1, optionIds: [white, black] })))!.message, /فقط یکی/);
  assert.match((await caught(() => setQuoteLine(d, c.broker, qid, { kind: 'offering', offeringId: c.pkg, qty: 1, optionIds: [off] })))!.message, /برای این قلم نیست/);
  await setQuoteLine(d, c.broker, qid, { kind: 'offering', offeringId: c.pkg, qty: 1, optionIds: [black, big] });
  await setQuoteLine(d, c.broker, qid, { kind: 'offering', offeringId: c.pkg, qty: 2, optionIds: [big, black] }); // same picks in another order: same line
  await setQuoteLine(d, c.broker, qid, { kind: 'offering', offeringId: c.pkg, qty: 1, optionIds: [white] });
  const q = await getQuote(d, c.broker, qid);
  assert.equal(q.lines.length, 2);
  const dear = q.lines.find((l) => l.optionIds.includes(black))!;
  assert.equal(dear.listPriceRials, 80 * B * 1.35);
  assert.equal(dear.totalRials, 2 * 80 * B * 1.35);
  assert.equal(dear.options, 'رنگ: مشکی · ظرفیت: ۲۰ تن');
  assert.equal(q.lines.find((l) => l.optionIds.includes(white))!.listPriceRials, 80 * B);
  assert.equal(await sendQuote(d, c.broker, qid), 'sent');
  const body = (await getQuote(d, c.broker, qid)).body!;
  assert.match(body, /\(رنگ: مشکی · ظرفیت: ۲۰ تن\)/);
});
