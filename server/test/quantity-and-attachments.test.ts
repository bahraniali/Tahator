/**
 * 0.6.8 (owner 2026-12-15, decision 0047): coin, gold and currency are given by quantity at the price of the day, and a proforma, a photo,
 * an appraisal report or a price source can be attached where the price comes from — each file seen only by those who may see its record.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { B, barterCase, cast, likedOffer } from './scenario.ts';
import { listAssetTypes } from '../src/domain/projects/assetTypes.ts';
import { commitShare, createAsset } from '../src/domain/projects/projects.ts';
import { priceOfDay, setAssetPrice } from '../src/domain/projects/assetPrices.ts';
import { addLeg, dealOfCase } from '../src/domain/deals/deals.ts';
import { assertOwnerAccess } from '../src/domain/documents/access.ts';
import { createRequestWithItems } from '../src/domain/requests/requests.ts';

/** The field a refused call names, or null when it went through. */
async function fieldOf(p: Promise<unknown>): Promise<string | null> {
  try { await p; return null; } catch (e) { return (e as { field?: string }).field ?? (e as Error).name; }
}

async function coins(c: Awaited<ReturnType<typeof cast>>, quantity: number) {
  const types = await listAssetTypes(c.w.deps, c.broker);
  const coin = types.find((t) => t.key === 'coin')!;
  const id = await createAsset(c.w.deps, c.w.admin, { typeId: coin.id, ownerPartyId: c.builder, title: 'سکهٔ تمام', quantity, attrs: { coin_kind: 'تمام', sealed: '1' }, baseValueRials: quantity * B });
  return { typeId: coin.id, assetId: id };
}

test('finance sets the price of the day of a coin; the broker cannot; an older price is marked stale', async () => {
  const c = await cast();
  const { typeId } = await coins(c, 10);
  assert.equal(await priceOfDay(c.w.deps, typeId), null);
  assert.notEqual(await fieldOf(setAssetPrice(c.w.deps, c.broker, typeId, { priceRials: B })), null);
  await setAssetPrice(c.w.deps, c.finance1, typeId, { priceRials: B, note: 'بازار' });
  const p = (await priceOfDay(c.w.deps, typeId))!;
  assert.equal(p.priceRials, B);
  assert.equal(p.stale, false);
  assert.equal((await priceOfDay(c.w.deps, typeId, '2099-01-01'))!.stale, true);
  const apartment = (await listAssetTypes(c.w.deps, c.broker)).find((t) => t.key === 'apartment')!;
  assert.equal(await fieldOf(setAssetPrice(c.w.deps, c.finance1, apartment.id, { priceRials: B })), 'typeId');
  const listed = (await listAssetTypes(c.w.deps, c.broker)).find((t) => t.id === typeId)!;
  assert.equal(listed.price?.priceRials, B);
  assert.equal(listed.prices.length, 1);
});

test('three coins of ten go into a deal at the price of the day; more than is free is refused, by quantity', async () => {
  const c = await cast();
  const { typeId, assetId } = await coins(c, 10);
  const caseId = await barterCase(c);
  const dealId = (await dealOfCase(c.w.deps, caseId))!.id;
  const leg = { fromPartyId: c.builder, toPartyId: c.supplier, kind: 'asset_share' as const, assetId };
  assert.equal(await fieldOf(addLeg(c.w.deps, c.broker, dealId, { ...leg, assetQuantity: 3 })), 'valueRials', 'no price, no value');
  await setAssetPrice(c.w.deps, c.finance1, typeId, { priceRials: B });
  const [id] = await addLeg(c.w.deps, c.broker, dealId, { ...leg, assetQuantity: 3 });
  const row = await c.w.deps.db.q.selectFrom('deal_legs').selectAll().where('id', '=', id!).executeTakeFirstOrThrow();
  assert.equal(row.value_rials, 3 * B);
  assert.equal(row.quantity_x100, 300);
  assert.equal(row.share_bp, 3000);
  assert.equal(row.unit, 'عدد');
  assert.equal(await fieldOf(addLeg(c.w.deps, c.broker, dealId, { ...leg, assetQuantity: 8 })), 'assetQuantity');
  assert.equal(await fieldOf(addLeg(c.w.deps, c.broker, dealId, { ...leg, assetQuantity: 0 })), 'assetQuantity');
  const [rest] = await addLeg(c.w.deps, c.broker, dealId, { ...leg, assetQuantity: 7, valueRials: 6 * B });
  const r2 = await c.w.deps.db.q.selectFrom('deal_legs').selectAll().where('id', '=', rest!).executeTakeFirstOrThrow();
  assert.equal(r2.value_rials, 6 * B, 'a typed value wins');
  assert.equal(r2.share_bp, 7000);
});

test('one coin of three, three times: the shares add up to exactly 100 % and a fourth is refused', async () => {
  const c = await cast();
  const { assetId } = await coins(c, 3);
  const caseId = await barterCase(c);
  const dealId = (await dealOfCase(c.w.deps, caseId))!.id;
  const give = () => c.w.deps.db.tx(() => commitShare(c.w.deps, { assetId, partyId: c.supplier, shareBp: 1, dealId, quantityX100: 100 }));
  await give(); await give(); await give();
  const rows = await c.w.deps.db.q.selectFrom('asset_shares').select(['share_bp', 'quantity_x100']).where('asset_id', '=', assetId).orderBy('id').execute();
  assert.deepEqual(rows.map((r) => r.share_bp), [3333, 3333, 3334]);
  assert.equal(rows.reduce((s, r) => s + r.share_bp, 0), 10000);
  assert.deepEqual(rows.map((r) => r.quantity_x100), [100, 100, 100]);
  assert.equal(await fieldOf(give()), 'assetId');
});

test('a proforma is seen by its supplier, by the builder only once sent; the builder reply is never seen by the supplier', async () => {
  const c = await cast();
  const { needId, offerId } = await likedOffer(c);
  const supplier = await c.w.portal(c.supplier);
  const builder = await c.w.portal(c.builder);
  const other = await c.w.portal(await c.w.party(['supplier'], 'دیگری'));
  const ok = (p: Promise<void>) => p.then(() => true, () => false);
  assert.equal(await ok(assertOwnerAccess(c.w.deps, supplier, 'offer', offerId, true)), true);
  assert.equal(await ok(assertOwnerAccess(c.w.deps, other, 'offer', offerId)), false);
  assert.equal(await ok(assertOwnerAccess(c.w.deps, supplier, 'offer_reply', offerId)), false);
  assert.equal(await ok(assertOwnerAccess(c.w.deps, supplier, 'need', needId, true)), false, 'a supplier never uploads to the builder item');
  assert.equal(await ok(assertOwnerAccess(c.w.deps, builder, 'need', needId, true)), true);
  for (const t of ['valuation', 'price', 'rate', 'asset_price'] as const) assert.equal(await ok(assertOwnerAccess(c.w.deps, builder, t, 1)), false, t);
  // a liked offer was shown to the builder when it answered, so the builder now sees it, read-only
  assert.equal(await ok(assertOwnerAccess(c.w.deps, builder, 'offer', offerId)), true);
  assert.equal(await ok(assertOwnerAccess(c.w.deps, builder, 'offer', offerId, true)), false);
  assert.equal(await ok(assertOwnerAccess(c.w.deps, builder, 'offer_reply', offerId, true)), true);
});

test('a request with items returns the item ids in order, so each item can take its photo', async () => {
  const c = await cast();
  const r = await createRequestWithItems(c.w.deps, await c.w.portal(c.builder), { items: [{ categoryId: 11, spec: 'سایز ۱۶', qty: '40', unit: 'تن' }, { categoryId: 2, qty: '1200', unit: 'کیسه' }] });
  assert.equal(r.itemIds.length, 2);
  assert.ok(r.itemIds[0]! < r.itemIds[1]!);
});
