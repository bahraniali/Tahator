/**
 * 0.6.6 (owner 2026-12-14, decision 0044): asset types. Not every asset is a project unit and not every asset has an area.
 * The default types come with the migration; an asset of a type is checked against its attributes and measured in its unit;
 * the manager adds a type or an attribute and switches one off; an old-style asset still gets a type.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { cast } from './scenario.ts';
import { addAssetType, addAssetTypeAttr, listAssetTypes, setAssetTypeActive } from '../src/domain/projects/assetTypes.ts';
import { createAsset, listAssets } from '../src/domain/projects/projects.ts';

const B = 1_000_000_000;

/** The field a refused call names, or null when it went through. */
async function fieldOf(p: Promise<unknown>): Promise<string | null> {
  try { await p; return null; } catch (e) { return (e as { field?: string }).field ?? 'no field'; }
}

test('the default types are there, each with its unit and attributes; the cheque type starts off', async () => {
  const c = await cast();
  const types = await listAssetTypes(c.w.deps, c.broker);
  const names = types.map((t) => t.key);
  for (const k of ['apartment', 'land', 'car', 'coin', 'gold', 'currency', 'rebar', 'cement']) assert.ok(names.includes(k), k);
  assert.ok(!names.includes('cheque'), 'off types are not offered');
  const all = await listAssetTypes(c.w.deps, c.admin2, { includeInactive: true });
  assert.ok(all.some((t) => t.key === 'cheque' && !t.active));
  const car = types.find((t) => t.key === 'car')!;
  assert.equal(car.measureUnit, 'دستگاه');
  assert.equal(car.divisible, false);
  assert.deepEqual(car.attrs.filter((a) => a.required).map((a) => a.key), ['maker', 'model', 'year']);
});

test('a car, coins and rebar are assets with their own attributes and quantity; no area is asked', async () => {
  const c = await cast();
  const d = c.w.deps;
  const types = await listAssetTypes(d, c.broker);
  const id = (k: string) => types.find((t) => t.key === k)!.id;
  const car = await createAsset(d, c.w.admin, { typeId: id('car'), ownerPartyId: c.builder, title: 'پژو ۲۰۷', attrs: { maker: 'ایران‌خودرو', model: '۲۰۷', year: '1402' }, baseValueRials: 8 * B });
  const coins = await createAsset(d, c.w.admin, { typeId: id('coin'), ownerPartyId: c.builder, title: 'سکه', quantity: 10, attrs: { coin_kind: 'تمام', sealed: '1' }, baseValueRials: 4 * B });
  const rebar = await createAsset(d, c.w.admin, { typeId: id('rebar'), ownerPartyId: c.supplier, title: 'میلگرد ۱۴', quantity: 20.5, attrs: { size: '14' }, baseValueRials: 6 * B });
  const list = await listAssets(d, c.broker);
  const row = (x: number) => list.find((a) => a.id === x)!;
  assert.equal(row(car).kind, 'other');
  assert.equal(row(car).typeName, 'خودرو');
  assert.equal(row(car).quantity, 1);
  assert.equal(row(car).areaM2x100, null);
  assert.deepEqual(row(car).attrs.map((a) => a.key), ['maker', 'model', 'year']);
  assert.equal(row(coins).quantity, 10);
  assert.equal(row(coins).measureUnit, 'عدد');
  assert.equal(row(rebar).quantity, 20.5);
});

test('a type refuses a missing required attribute, a wrong choice, an unknown attribute and half a car', async () => {
  const c = await cast();
  const d = c.w.deps;
  const types = await listAssetTypes(d, c.broker);
  const id = (k: string) => types.find((t) => t.key === k)!.id;
  const base = { ownerPartyId: c.builder, title: 'دارایی', baseValueRials: B };
  assert.equal(await fieldOf(createAsset(d, c.w.admin, { ...base, typeId: id('car'), attrs: { maker: 'x', model: 'y' } })), 'attrs.year');
  assert.equal(await fieldOf(createAsset(d, c.w.admin, { ...base, typeId: id('land'), attrs: { area: '300', usage: 'تفریحی' } })), 'attrs.usage');
  assert.equal(await fieldOf(createAsset(d, c.w.admin, { ...base, typeId: id('coin'), quantity: 2, attrs: { coin_kind: 'تمام', color: 'زرد' } })), 'attrs.color');
  assert.equal(await fieldOf(createAsset(d, c.w.admin, { ...base, typeId: id('car'), quantity: 1.5, attrs: { maker: 'x', model: 'y', year: '1400' } })), 'quantity');
  assert.equal(await fieldOf(createAsset(d, c.w.admin, { ...base, typeId: id('rebar'), attrs: { size: '14' } })), 'quantity');
  assert.equal(await fieldOf(createAsset(d, c.w.admin, { ...base, typeId: id('participation') })), 'projectId');
});

test('an apartment takes its area and floor from its attributes; in a project it is a unit under construction', async () => {
  const c = await cast();
  const d = c.w.deps;
  const apt = (await listAssetTypes(d, c.broker)).find((t) => t.key === 'apartment')!;
  const a = await createAsset(d, c.w.admin, { typeId: apt.id, projectId: c.project, ownerPartyId: c.builder, title: 'واحد ۹', attrs: { floor: '4', area: '95.5', parking: '1', deed: 'تک‌برگ' }, baseValueRials: 50 * B });
  const r = (await listAssets(d, c.broker, { projectId: c.project })).find((x) => x.id === a)!;
  assert.equal(r.kind, 'unit_under_construction');
  assert.equal(r.areaM2x100, 9550);
  assert.equal(r.floor, 4);
  assert.equal(r.parkingCount, 1);
  assert.equal(r.quantity, 95.5);
  const old = (await listAssets(d, c.broker)).find((x) => x.id === c.unit)!;
  assert.equal(old.typeName, apt.name, 'an asset made the old way still gets a type');
});

test('the manager adds a type and an attribute and switches a type off; a broker cannot', async () => {
  const c = await cast();
  const d = c.w.deps;
  assert.ok(await fieldOf(addAssetType(d, c.broker, { name: 'تیرآهن', family: 'commodity', measureUnit: 'شاخه' })));
  const t = await addAssetType(d, c.admin2, { name: 'تیرآهن', family: 'commodity', measureUnit: 'شاخه', divisible: false, valuation: 'unit_price' });
  assert.equal(await fieldOf(addAssetType(d, c.admin2, { name: 'تیرآهن', family: 'commodity', measureUnit: 'شاخه' })), 'name');
  await addAssetTypeAttr(d, c.admin2, t, { label: 'سایز', kind: 'choice', choices: 'ای‌پی ۱۴، ای‌پی ۱۶', required: true });
  assert.equal(await fieldOf(addAssetTypeAttr(d, c.admin2, t, { label: 'رنگ', kind: 'choice', choices: 'قرمز' })), 'choices');
  const made = (await listAssetTypes(d, c.broker)).find((x) => x.id === t)!;
  assert.deepEqual(made.attrs.map((a) => [a.label, a.choices.length, a.required]), [['سایز', 2, true]]);
  const asset = await createAsset(d, c.w.admin, { typeId: t, ownerPartyId: c.supplier, title: 'تیرآهن ۱۴', quantity: 30, attrs: { [made.attrs[0]!.key]: 'ای‌پی ۱۴' }, baseValueRials: B });
  assert.ok(asset);
  await setAssetTypeActive(d, c.admin2, t, false);
  assert.ok(!(await listAssetTypes(d, c.broker)).some((x) => x.id === t));
  assert.equal(await fieldOf(createAsset(d, c.w.admin, { typeId: t, ownerPartyId: c.supplier, title: 'تیرآهن ۱۶', quantity: 3, baseValueRials: B })), 'typeId');
  assert.equal((await listAssets(d, c.broker)).find((x) => x.id === asset)?.typeName, 'تیرآهن', 'an old asset keeps its type');
});
