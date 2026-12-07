/**
 * The fixed category tree: seeded defaults, resolving a name or id, admin add and switch-off, and matching by node and top category.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught, world } from './helpers.ts';
import { addCategory, listCategories, setCategoryActive } from '../src/domain/catalog/categories.ts';
import { createOffering } from '../src/domain/catalog/catalog.ts';
import { createRequest } from '../src/domain/requests/requests.ts';
import { matchesFor } from '../src/domain/requests/matching.ts';

const B = 1_000_000_000;

test('the default tree has 13 goods and 9 service categories, each with subcategories and units', async () => {
  const w = await world();
  const tree = await listCategories(w.deps, w.admin);
  assert.equal(tree.filter((c) => c.kind === 'goods').length, 13);
  assert.equal(tree.filter((c) => c.kind === 'service').length, 9);
  assert.ok(tree.every((c) => c.children.length >= 3 && c.units.length >= 1));
  const steel = tree.find((c) => c.name === 'آهن‌آلات')!;
  assert.ok(steel.children.some((s) => s.name === 'میلگرد' && s.units[0] === 'تن'));
});

test('an offering or request takes a node by id or by name; free text outside the tree is refused', async () => {
  const w = await world();
  const s = await w.party(['supplier'], 'فولاد البرز');
  const rebar = (await listCategories(w.deps, w.admin)).find((c) => c.name === 'آهن‌آلات')!.children.find((c) => c.name === 'میلگرد')!;
  const id = await createOffering(w.deps, w.admin, { supplierPartyId: s, categoryId: rebar.id, title: 'میلگرد ۱۶', kind: 'goods', barterPriceRials: 5 * B });
  const row = await w.deps.db.q.selectFrom('offerings').select(['category', 'category_id']).where('id', '=', id).executeTakeFirstOrThrow();
  assert.deepEqual(row, { category: 'میلگرد', category_id: rebar.id });
  const e = await caught(() => createRequest(w.deps, w.admin, { partyId: s, direction: 'offer', category: 'چیزی که نیست', title: 'پیشنهاد آزمایشی' }));
  assert.match(e!.message, /دسته را از فهرست/);
});

test('the admin adds a subcategory and switches one off; an off node is hidden and refused, its old rows stay', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const top = (await listCategories(w.deps, w.admin)).find((c) => c.name === 'آسانسور')!;
  assert.equal((await caught(() => addCategory(w.deps, broker, { parentId: top.id, name: 'بالابر' })))!.name, 'Forbidden');
  const lift = await addCategory(w.deps, w.admin, { parentId: top.id, name: 'بالابر' });
  assert.match((await caught(() => addCategory(w.deps, w.admin, { parentId: top.id, name: 'بالابر' })))!.message, /این نام/);
  const s = await w.party(['supplier']);
  const off = await createOffering(w.deps, w.admin, { supplierPartyId: s, categoryId: lift, title: 'بالابر بار', kind: 'goods' });
  await setCategoryActive(w.deps, w.admin, lift, false);
  const shown = (await listCategories(w.deps, w.admin)).find((c) => c.id === top.id)!;
  assert.ok(!shown.children.some((c) => c.id === lift));
  assert.ok((await listCategories(w.deps, w.admin, { includeInactive: true })).find((c) => c.id === top.id)!.children.some((c) => c.id === lift && !c.active));
  assert.match((await caught(() => createOffering(w.deps, w.admin, { supplierPartyId: s, categoryId: lift, title: 'بالابر دوم', kind: 'goods' })))!.message, /دسته را از فهرست/);
  assert.ok(await w.deps.db.q.selectFrom('offerings').select('id').where('id', '=', off).executeTakeFirst());
});

test('matching: the same subcategory scores «هم‌دسته», a sibling under the same top scores «دسته نزدیک»', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const tree = await listCategories(w.deps, w.admin);
  const sub = (top: string, name: string) => tree.find((c) => c.name === top)!.children.find((c) => c.name === name)!.id;
  const builder = await w.party(['builder'], 'سازنده');
  const a = await w.party(['supplier'], 'فروشنده میلگرد');
  const b = await w.party(['supplier'], 'فروشنده تیرآهن');
  await createOffering(w.deps, w.admin, { supplierPartyId: a, categoryId: sub('آهن‌آلات', 'میلگرد'), title: 'میلگرد', kind: 'goods', barterPriceRials: 10 * B });
  await createOffering(w.deps, w.admin, { supplierPartyId: b, categoryId: sub('آهن‌آلات', 'تیرآهن'), title: 'تیرآهن', kind: 'goods', barterPriceRials: 10 * B });
  const need = await createRequest(w.deps, broker, { partyId: builder, direction: 'need', categoryId: sub('آهن‌آلات', 'میلگرد'), title: 'میلگرد برج', estValueRials: 10 * B });
  const m = await matchesFor(w.deps, broker, need);
  assert.ok(m.find((x) => x.partyId === a)!.why.includes('هم‌دسته'));
  assert.ok(m.find((x) => x.partyId === b)!.why.includes('دسته نزدیک'));
});
