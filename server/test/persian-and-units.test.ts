/**
 * 0.6.4 (lessons from the Kashi design system, and the owner's project-wizard asks): Persian folding, keyboard fix and search; numbers
 * in words in the contract text; IBAN, card, company id and mobile checks on parties; direction controls dropped at the HTTP door;
 * holidays; and the project wizard's parking spaces, storerooms, prices, shared spaces and floors drawn to scale.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { serve, usernameOf } from './http-helpers.ts';
import {
  checkBankAccount, foldForSearch, holidayOf, isValidCardNumber, isValidCompanyId, isValidIban, matchesSearch, normalizeMobile, numberToWords, searchForms, stripBidiControls, tomanWords,
} from '../../shared/persian.ts';
import { createParty, listParties } from '../src/domain/parties/parties.ts';
import { createProjectWithUnits, projectDetail, setAmenities } from '../src/domain/projects/projects.ts';
import { unitShares } from '../../client/src/lib/plan.ts';

const B = 1_000_000_000;
/** The field a domain error names, or null when nothing was thrown. */
const caught = async (fn: () => unknown): Promise<{ field: string | undefined; message: string } | null> => {
  try { await fn(); return null; } catch (e) { return { field: (e as { field?: string }).field, message: (e as Error).message }; }
};

test('numbers in words: thousands without «یک», «و» between groups, negatives, and rials read as toman', () => {
  assert.equal(numberToWords(0), 'صفر');
  assert.equal(numberToWords(1000), 'هزار');
  assert.equal(numberToWords(1_001_011), 'یک میلیون و هزار و یازده');
  assert.equal(numberToWords(4_200_000_000), 'چهار میلیارد و دویست میلیون');
  assert.equal(numberToWords(-25), 'منفی بیست و پنج');
  assert.equal(tomanWords(42 * B), 'چهار میلیارد و دویست میلیون تومان');
});

test('search folding: Arabic letters, half-spaces and Persian digits fold together; a word typed on the English keyboard is tried in Persian', () => {
  assert.equal(foldForSearch('علي‌رضا ۱۲ كاشي'), 'علیرضا12کاشی');
  assert.deepEqual(searchForms('sghl'), ['sghl', 'سلام']);
  assert.deepEqual(searchForms('ali'), ['ali'], 'a real Latin word is not converted');
  assert.ok(matchesSearch('شرکت کاشی‌سازان', 'كاشيسازان'));
  assert.ok(!matchesSearch('آسانسور البرز', 'پنجره'));
});

test('identifiers: IBAN and card check digits with the bank as a hint, company national id, and mobile numbers in one form', () => {
  assert.ok(isValidIban('IR062960000000100324200001'));
  assert.ok(isValidIban('۰۶۲۹۶۰۰۰۰۰۰۰۱۰۰۳۲۴۲۰۰۰۰۱'), 'without IR, in Persian digits');
  assert.ok(!isValidIban('IR062960000000100324200002'));
  assert.deepEqual(checkBankAccount('IR82 0540 1026 8002 0817 9090 02'), { ok: true, kind: 'iban', bank: 'بانک پارسیان', normalized: 'IR820540102680020817909002' });
  assert.equal(checkBankAccount('6037991000000012').bank, 'بانک ملی');
  assert.equal(checkBankAccount('6037991000000013').ok, false);
  assert.equal(checkBankAccount('0123456789').kind, 'account');
  assert.ok(isValidCardNumber('4111 1111 1111 1111'));
  assert.ok(!isValidCardNumber('0000000000000000'));
  assert.ok(isValidCompanyId('10380284790'));
  assert.ok(!isValidCompanyId('10380284791'));
  assert.equal(normalizeMobile('+98 912 345 6789'), '09123456789');
  assert.equal(normalizeMobile('۰۹۱۲۳۴۵۶۷۸۹'), '09123456789');
  assert.equal(normalizeMobile('0912345678'), null);
});

test('holidays: Friday, fixed solar holidays by name, lunar ones as «احتمالاً»', () => {
  assert.equal(holidayOf('2026-12-18'), 'جمعه');
  assert.equal(holidayOf('2027-03-21'), 'تعطیل رسمی: عید نوروز');
  assert.equal(holidayOf('2026-12-14'), null);
  assert.match(holidayOf('2027-03-09') ?? holidayOf('2027-03-10') ?? '', /^احتمالاً تعطیل: عید فطر$/);
});

test('parties: a wrong IBAN, card, company id or mobile is refused on its field; search finds names across Arabic letters and the English keyboard', async () => {
  const w = await world();
  const make = (x: Record<string, string>) => caught(() => createParty(w.deps, w.admin, { kind: 'company', name: 'شرکت آزمون', roles: ['supplier'], ...x }));
  assert.equal((await make({ bankAccount: 'IR062960000000100324200002' }))!.field, 'bankAccount');
  assert.equal((await make({ bankAccount: '6037991000000013' }))!.field, 'bankAccount');
  assert.equal((await make({ nationalId: '10380284791' }))!.field, 'nationalId');
  assert.equal((await make({ phone: '0912 345 678' }))!.field, 'phone');
  const id = await createParty(w.deps, w.admin, { kind: 'company', name: 'كاشي سازان علي', roles: ['supplier'], nationalId: '10380284790', bankAccount: 'IR062960000000100324200001', phone: '+98 912 345 6789' });
  const row = await w.deps.db.q.selectFrom('parties').select(['phone']).where('id', '=', id).executeTakeFirstOrThrow();
  assert.equal(row.phone, '09123456789', 'mobile stored in one form');
  const landline = await createParty(w.deps, w.admin, { kind: 'company', name: 'دفتر مرکزی', roles: ['supplier'], phone: '021-88776655' });
  assert.equal((await w.deps.db.q.selectFrom('parties').select('phone').where('id', '=', landline).executeTakeFirstOrThrow()).phone, '021-88776655');
  const names = async (q: string) => (await listParties(w.deps, w.admin, { q })).map((p) => p.name);
  assert.deepEqual(await names('کاشی‌سازان'), ['كاشي سازان علي']);
  assert.deepEqual(await names('علی'), ['كاشي سازان علي']);
  assert.deepEqual(await names('ntjv'), ['دفتر مرکزی'], 'typed on the English keyboard');
  assert.deepEqual(await names('100%'), [], 'a % is searched as a character');
});

test('invisible direction controls are dropped from every string a request sends', async () => {
  assert.equal(stripBidiControls('شرکت\u202Eabc\u2066x\u2069'), 'شرکتabcx');
  const w = await world();
  const s = await serve(w);
  try {
    const c = s.client();
    await c.login(await usernameOf(w, w.admin.userId), 'admin-password-1');
    const r = await c.call('POST', '/api/parties', { kind: 'company', name: 'نمای\u202E سنگ', roles: ['supplier'] }, { 'Idempotency-Key': 'bidi-1' });
    assert.equal(r.status, 200);
    const row = await w.deps.db.q.selectFrom('parties').select('name').where('id', '=', r.json.id).executeTakeFirstOrThrow();
    assert.equal(row.name, 'نمای سنگ');
  } finally { await s.close(); }
});

test('project wizard: units carry parking spaces and storerooms with their prices; the project keeps its prices and shared spaces; floors above and below', async () => {
  const w = await world();
  const builder = await w.party(['builder']);
  const units = [
    { floor: -1, title: 'واحد زیرزمین', areaM2: 80, baseValueRials: 40 * B, parkingCount: 0, storageCount: 1, storagePriceRials: B },
    { floor: 1, title: 'واحد ۱', areaM2: 100, baseValueRials: 50 * B + 2 * 3 * B + B, parkingCount: 2, storageCount: 1, parkingPriceRials: 3 * B, storagePriceRials: B },
    { floor: 1, title: 'واحد ۲', areaM2: 200, baseValueRials: 100 * B, parkingCount: 1, storageCount: 0, parkingPriceRials: 3 * B },
  ];
  assert.match((await caught(() => createProjectWithUnits(w.deps, w.admin, { name: 'برج پارکینگ', builderPartyId: builder, units: [{ ...units[0]!, parkingCount: 30 }] })))!.message, /پارکینگ بین ۰ تا ۲۰/);
  const id = await createProjectWithUnits(w.deps, w.admin, { name: 'برج پارکینگ', builderPartyId: builder, priceM2Rials: 500_000_000, parkingPriceRials: 3 * B, storagePriceRials: B, units, amenities: ['استخر', 'سالن اجتماعات', 'استخر', ' لابی '] });
  const d = await projectDetail(w.deps, w.admin, id);
  assert.deepEqual(d.floors.map((f) => f.floor), [1, -1]);
  assert.deepEqual(d.amenities, ['استخر', 'سالن اجتماعات', 'لابی'], 'each once, trimmed');
  assert.equal(d.priceM2Rials, 500_000_000);
  const u1 = d.floors[0]!.units.find((u) => u.title === 'واحد ۱')!;
  assert.deepEqual([u1.parkingCount, u1.storageCount, u1.parkingPriceRials, u1.storagePriceRials], [2, 1, 3 * B, B]);
  await setAmenities(w.deps, w.admin, id, ['روف‌گاردن']);
  assert.deepEqual((await projectDetail(w.deps, w.admin, id)).amenities, ['روف‌گاردن']);
  assert.equal((await caught(() => setAmenities(w.deps, w.admin, id, ['x'])))!.field, 'amenities');
});

test('floor plan: a 200 m² unit is drawn twice as wide as a 100 m² one, relative to the widest floor; a unit without area takes the average', () => {
  const s = unitShares([{ units: [{ areaM2: 200 }, { areaM2: 100 }] }, { units: [{ areaM2: 100 }, { areaM2: null }] }]);
  assert.deepEqual(s[0], [200 / 300, 100 / 300]);
  assert.equal(s[0]![0]! / s[0]![1]!, 2);
  assert.ok(Math.abs(s[1]![1]! - (400 / 3) / 300) < 1e-9);
});
