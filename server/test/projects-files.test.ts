/**
 * 0.3 phase 4: the project wizard's floor table in one transaction, the project page, and files with labels, CAD types read from the
 * first bytes, and a project plan for a floor shown on that floor's units.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught, world } from './helpers.ts';
import { addUnits, createProjectWithUnits, projectDetail } from '../src/domain/projects/projects.ts';
import { listDocuments, sniffType, storeDocument } from '../src/domain/documents/documents.ts';
import { assertOwnerAccess } from '../src/domain/documents/access.ts';
import { createOffering } from '../src/domain/catalog/catalog.ts';

const B = 1_000_000_000;

test('the file type comes from the first bytes: images, PDF, ZIP and CAD are kept; anything else is refused', () => {
  const t = (bytes: number[] | string, name = 'x') => sniffType(typeof bytes === 'string' ? Buffer.from(bytes, 'latin1') : Buffer.from(bytes), name)?.ext ?? null;
  assert.equal(t([0xff, 0xd8, 0xff, 0xe0]), 'jpg');
  assert.equal(t('\x89PNG\r\n\x1a\n....'), 'png');
  assert.equal(t('%PDF-1.7 ...'), 'pdf');
  assert.equal(t('PK\x03\x04....'), 'zip');
  assert.equal(t('AC1032\0\0\0'), 'dwg');
  assert.equal(t('  0\r\nSECTION\r\n  2\r\nHEADER'), 'dxf');
  assert.equal(t('(DWF V06.00)'), 'dwf');
  assert.equal(t('ISO-10303-21;\nHEADER;'), 'ifc');
  assert.equal(t([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0], 'tower.rvt'), 'rvt');
  assert.equal(t([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0], 'macro.doc'), null, 'an Office file is not a plan');
  assert.equal(t('#!/bin/sh\nrm -rf /', 'plan.dwg'), null, 'a script named like a plan is refused');
  assert.equal(t([0x4d, 0x5a, 0x90, 0], 'setup.pdf'), null, 'an executable named like a PDF is refused');
});

test('the wizard makes a project and its floor table at once; a bad unit stops everything', async () => {
  const w = await world();
  const builder = await w.party(['builder'], 'سازنده');
  const land = await w.party(['landowner'], 'مالک زمین');
  const units = [1, 2, 3].flatMap((floor) => [1, 2].map((n) => ({ floor, title: `واحد ${floor}${n}`, areaM2: 100, baseValueRials: 50 * B, ownerPartyId: n === 2 && floor === 3 ? land : undefined })));
  const bad = [...units, { floor: 4, title: 'واحد بد', baseValueRials: -1 }];
  assert.match((await caught(() => createProjectWithUnits(w.deps, w.admin, { name: 'برج آزمون', builderPartyId: builder, landownerPartyId: land, units: bad })))!.message, /واحد بد/);
  assert.equal((await w.deps.db.q.selectFrom('projects').select('id').execute()).length, 0, 'nothing half-made');
  const id = await createProjectWithUnits(w.deps, w.admin, { name: 'برج آزمون', builderPartyId: builder, landownerPartyId: land, units });
  const other = await w.party(['builder']);
  assert.match((await caught(() => addUnits(w.deps, w.admin, id, [{ floor: 5, title: 'واحد بیگانه', baseValueRials: B, ownerPartyId: other }])))!.message, /مالک واحد/);
  await addUnits(w.deps, w.admin, id, [{ floor: 4, title: 'پنت‌هاوس', baseValueRials: 90 * B }]);
  const d = await projectDetail(w.deps, w.admin, id);
  assert.deepEqual(d.floors.map((f) => f.floor), [4, 3, 2, 1]);
  assert.equal(d.unitCount, 7);
  assert.equal(d.floors.find((f) => f.floor === 3)!.units.filter((u) => u.ownerPartyId === land).length, 1);
  assert.equal(d.totalValueRials, 6 * 50 * B + 90 * B);
});

test('a plan for floor 3 shows on floor-3 units as inherited; a plan for all floors shows on every unit; a supplier reaches only its own catalog files', async () => {
  const w = await world();
  const builder = await w.party(['builder']);
  const id = await createProjectWithUnits(w.deps, w.admin, { name: 'برج نقشه', builderPartyId: builder, units: [{ floor: 3, title: 'واحد ۳', baseValueRials: B }, { floor: 4, title: 'واحد ۴', baseValueRials: B }] });
  const [u3, u4] = (await projectDetail(w.deps, w.admin, id)).floors.flatMap((f) => f.units).sort((a, b) => (a.floor ?? 0) - (b.floor ?? 0));
  const pdf = Buffer.from('%PDF-1.4 plan');
  await storeDocument(w.deps, w.admin, { type: 'project', id }, { name: 'floor3.pdf', data: pdf, kind: 'plan_arch', floor: 3 });
  await storeDocument(w.deps, w.admin, { type: 'project', id }, { name: 'structure.dwg', data: Buffer.from('AC1027 data'), kind: 'plan_struct' });
  await storeDocument(w.deps, w.admin, { type: 'project', id }, { name: 'site.jpg', data: Buffer.from([0xff, 0xd8, 0xff, 1]) });
  const on3 = await listDocuments(w.deps, { type: 'asset', id: u3!.id });
  const on4 = await listDocuments(w.deps, { type: 'asset', id: u4!.id });
  assert.deepEqual(on3.map((d) => d.name).sort(), ['floor3.pdf', 'structure.dwg']);
  assert.deepEqual(on4.map((d) => d.name), ['structure.dwg']);
  assert.ok(on3.every((d) => d.inherited));
  const site = (await listDocuments(w.deps, { type: 'project', id })).find((d) => d.name === 'site.jpg')!;
  assert.equal(site.kind, 'photo');
  assert.equal(site.mime, 'image/jpeg');
  assert.match((await caught(() => storeDocument(w.deps, w.admin, { type: 'project', id }, { name: 'x.exe', data: Buffer.from('MZ\x90\0', 'latin1') })))!.message, /پذیرفته نمی‌شود/);
  const s1 = await w.party(['supplier']);
  const s2 = await w.party(['supplier']);
  const o = await createOffering(w.deps, w.admin, { supplierPartyId: s1, category: 'سیمان', title: 'سیمان تیپ ۲', kind: 'goods' });
  await assertOwnerAccess(w.deps, await w.portal(s1), 'offering', o);
  const p2 = await w.portal(s2);
  assert.equal((await caught(() => assertOwnerAccess(w.deps, p2, 'offering', o)))!.name, 'NotFound');
});
