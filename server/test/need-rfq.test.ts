/**
 * 0.4 phase 3 (decision 0032): a request for quotes per need card in a barter request; the technical offer; finance's word on the price;
 * the builder compares quotes on its portal without the suppliers' names; the award marks the card's winner and joins the supplier.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught } from './helpers.ts';
import { cast, next, requestOf, B } from './scenario.ts';
import { getCase, openCase } from '../src/domain/board/cases.ts';
import { awardQuote, createRfq, getRfq, reviewQuotePrice, rfqsOfCase, submitQuote } from '../src/domain/procurement/procurement.ts';
import { portalHome } from '../src/domain/portal/portal.ts';

async function setup() {
  const c = await cast();
  const id = await openCase(c.w.deps, c.broker, { kind: 'barter', parties: [{ partyId: c.builder, side: 'builder' }], ...requestOf(c, 'آسانسور') });
  const needId = (await getCase(c.w.deps, c.w.admin, id)).needs[0]!.id;
  const other = await c.w.party(['supplier'], 'آسانسور البرز');
  return { c, id, needId, other };
}

test('a barter request asks for quotes per need card, from the assessment phase on, one open request per card', async () => {
  const { c, id, needId, other } = await setup();
  const input = { title: 'دو آسانسور', needId, items: [{ title: 'آسانسور ۸ نفره', lineKind: 'goods' as const, quantity: 2 }], supplierPartyIds: [c.supplier, other] };
  assert.match((await caught(() => createRfq(c.w.deps, c.broker, id, input)))!.message, /ارزیابی/);
  assert.equal(await next(c, id), 'qualification');
  assert.match((await caught(() => createRfq(c.w.deps, c.broker, id, { ...input, needId: undefined })))!.message, /کارت نیاز/);
  const rfq = await createRfq(c.w.deps, c.broker, id, input);
  assert.match((await caught(() => createRfq(c.w.deps, c.broker, id, input)))!.message, /استعلام باز/);
  const list = await rfqsOfCase(c.w.deps, id);
  assert.deepEqual(list.map((r) => [r.id, r.mode, r.needTitle, r.invited]), [[rfq, 'barter', 'آسانسور', 2]]);
  assert.equal((await getCase(c.w.deps, c.w.admin, id)).needs[0]!.rfqId, rfq);
  assert.equal((await getCase(c.w.deps, c.w.admin, id)).tabs.rfq, true);
});

test('quotes carry a technical offer; finance marks the price; the builder sees them by number only; the award marks the winner', async () => {
  const { c, id, needId, other } = await setup();
  await next(c, id);
  const rfq = await createRfq(c.w.deps, c.broker, id, { title: 'دو آسانسور', needId, items: [{ title: 'آسانسور', lineKind: 'goods', quantity: 2 }], supplierPartyIds: [c.supplier, other] });
  const sup = await c.w.portal(other);
  const q1 = await submitQuote(c.w.deps, sup, rfq, { goodsRials: 40 * B, servicesRials: 5 * B, deliveryDays: 60, techNote: 'موتور گیرلس، ضمانت دو ساله' });
  const q2 = await submitQuote(c.w.deps, c.broker, rfq, { supplierPartyId: c.supplier, goodsRials: 38 * B, servicesRials: 4 * B, deliveryDays: 90 });
  assert.equal((await caught(() => reviewQuotePrice(c.w.deps, c.broker, q1, { verdict: 'fair' })))?.name, 'Forbidden');
  assert.match((await caught(() => reviewQuotePrice(c.w.deps, c.finance1, q2, { verdict: 'low' })))!.message, /دلیل/);
  await reviewQuotePrice(c.w.deps, c.finance1, q1, { verdict: 'fair' });
  await reviewQuotePrice(c.w.deps, c.finance1, q2, { verdict: 'low', note: 'برند ناشناخته' });
  const staffView = await getRfq(c.w.deps, c.broker, rfq);
  assert.deepEqual(staffView.quotes.map((x) => [x.acceptsBarter, x.priceReview]), [[true, 'low'], [true, 'fair']]);
  const supView = await getRfq(c.w.deps, sup, rfq);
  assert.equal(supView.quotes.length, 1, 'a supplier sees only its own quote');
  assert.equal(supView.quotes[0]!.priceReview, null, 'and never finance\'s word on it');

  const home = await portalHome(c.w.deps, await c.w.portal(c.builder));
  assert.equal(home.comparisons.length, 1);
  assert.deepEqual(home.comparisons[0]!.quotes.map((x) => x.label), ['پیشنهاد ۱', 'پیشنهاد ۲']);
  const json = JSON.stringify(home.comparisons);
  assert.ok(!json.includes('آسانسور البرز') && !json.includes('تأسیسات پارس'), 'no supplier name before the mandate');
  assert.ok(!/supplier|partyId/i.test(json), 'no supplier id either');

  assert.equal(await awardQuote(c.w.deps, c.broker, rfq, q1), null, 'a barter award builds no deal yet');
  const after = await getCase(c.w.deps, c.w.admin, id);
  assert.equal(after.needs[0]!.awardedQuoteId, q1);
  assert.equal(after.needs[0]!.winnerName, 'آسانسور البرز');
  assert.ok(after.parties.some((p) => p.partyId === other && p.side === 'supplier'), 'the winner joins the case');
  assert.match((await caught(() => reviewQuotePrice(c.w.deps, c.finance1, q2, { verdict: 'fair' })))!.message, /بسته/);
});
