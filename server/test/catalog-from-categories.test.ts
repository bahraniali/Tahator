/**
 * 0.6.7 (owner 2026-12-14, decision 0046): an item of the supplier catalog is named from the category table, grouped by its top
 * category, and taken off or put back on the supplier's page instead of being deleted.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { cast } from './scenario.ts';
import { createOffering, listOfferings, setOfferingActive } from '../src/domain/catalog/catalog.ts';

test('an item takes its name from the category table, with an optional spec, and is grouped by its top category', async () => {
  const c = await cast();
  const d = c.w.deps;
  const plain = await createOffering(d, c.w.admin, { supplierPartyId: c.supplier, categoryId: 11, kind: 'goods', unit: 'تن', cashPriceRials: 1000 });
  const withSpec = await createOffering(d, c.w.admin, { supplierPartyId: c.supplier, categoryId: 11, spec: 'سایز ۱۴', kind: 'goods', cashPriceRials: 1000 });
  const list = await listOfferings(d, c.broker, { supplierPartyId: c.supplier });
  const row = (id: number) => list.find((o) => o.id === id)!;
  assert.equal(row(plain).title, 'میلگرد');
  assert.equal(row(withSpec).title, 'میلگرد، سایز ۱۴');
  assert.equal(row(plain).groupName, 'آهن‌آلات');
});

test('an item taken off leaves the catalog and the matching, shows on the supplier page, and comes back', async () => {
  const c = await cast();
  const d = c.w.deps;
  const id = await createOffering(d, c.w.admin, { supplierPartyId: c.supplier, categoryId: 11, kind: 'goods', cashPriceRials: 1000 });
  await assert.rejects(setOfferingActive(d, await c.w.staff(['viewer'], 'بیننده'), id, false));
  await setOfferingActive(d, c.w.admin, id, false);
  assert.ok(!(await listOfferings(d, c.broker)).some((o) => o.id === id));
  const page = await listOfferings(d, c.broker, { supplierPartyId: c.supplier, includeInactive: true });
  assert.equal(page.find((o) => o.id === id)?.active, false);
  await setOfferingActive(d, c.w.admin, id, true);
  assert.ok((await listOfferings(d, c.broker)).some((o) => o.id === id && o.active));
});
