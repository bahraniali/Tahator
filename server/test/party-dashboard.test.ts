/**
 * The party dashboard meeting (decision 0048): everyone changes their own password with the current one, a party has no settings
 * pages, and the rest of the owner's list for parties.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { caught, world } from './helpers.ts';
import { changeOwnPassword, login } from '../src/domain/auth/auth.ts';
import { barterCase, cast } from './scenario.ts';
import { createRequest } from '../src/domain/requests/requests.ts';
import { ownRequest, updateOwnRequest } from '../src/domain/requests/ownRequests.ts';
import { takeRequest } from '../src/domain/work/needs.ts';
import { listDocuments, storeDocument } from '../src/domain/documents/documents.ts';
import { removeDocument, restoreDocument } from '../src/domain/documents/removal.ts';
import { createProject } from '../src/domain/projects/projects.ts';
import { createOffering } from '../src/domain/catalog/catalog.ts';
import { addLeg, dealOfCase } from '../src/domain/deals/deals.ts';
import { reviewRow } from '../src/domain/projects/review.ts';
import { portalHome } from '../src/domain/portal/portal.ts';
import { citiesOf, DEFAULT_CITY, DEFAULT_PROVINCE, PROVINCES } from '../../shared/places.ts';
import { mapKeyStatus, mapPicture, matchPlace, reversePlace, searchPlaces, setMapKey } from '../src/domain/system/neshan.ts';

async function usernameOf(w: Awaited<ReturnType<typeof world>>, userId: number) {
  return (await w.deps.db.q.selectFrom('users').select('username').where('id', '=', userId).executeTakeFirstOrThrow()).username;
}

test('a party changes its own password only with the current one; other sessions end, the current one stays', async () => {
  const w = await world();
  const p = await w.party(['builder']);
  const me = await w.portal(p);
  const name = await usernameOf(w, me.userId);
  const here = await login(w.deps, name, 'password-12345');
  await login(w.deps, name, 'password-12345');
  assert.match((await caught(() => changeOwnPassword(w.deps, me, 'wrong-password', 'new-password-123')))!.message, /رمز فعلی درست نیست/);
  assert.match((await caught(() => changeOwnPassword(w.deps, me, 'password-12345', 'short')))!.message, /۱۰ نویسه/);
  assert.match((await caught(() => changeOwnPassword(w.deps, me, 'password-12345', 'password-12345')))!.message, /یکی است/);
  await changeOwnPassword(w.deps, me, 'password-12345', 'new-password-123', here.token);
  const sessions = await w.deps.db.q.selectFrom('sessions').select('id_hash').where('user_id', '=', me.userId).execute();
  assert.equal(sessions.length, 1, 'only the session that made the change is left');
  assert.ok(await login(w.deps, name, 'new-password-123'));
  assert.match((await caught(() => login(w.deps, name, 'password-12345')))!.message, /درست نیست/);
  const a = await w.deps.db.q.selectFrom('audit_log').select('action').where('action', '=', 'user.password.own').execute();
  assert.equal(a.length, 1);
});

test('five wrong current passwords lock the account like sign-in does', async () => {
  const w = await world();
  const staff = await w.staff(['broker']);
  for (let i = 0; i < 5; i++) await caught(() => changeOwnPassword(w.deps, staff, 'nope-nope-nope', 'new-password-123'));
  assert.match((await caught(() => changeOwnPassword(w.deps, staff, 'password-12345', 'new-password-123')))!.message, /چند تلاش ناموفق/);
});

const ITEMS = [{ categoryId: 11, spec: 'سایز ۱۶', qty: '40', unit: 'تن' }, { categoryId: 2, qty: '1200', unit: 'کیسه' }];

test('a party edits its own request while it is new: change an item, drop one, add one; another party gets 404; after review it is locked', async () => {
  const c = await cast();
  const d = c.w.deps;
  const me = await c.w.portal(c.builder);
  const id = await createRequest(d, me, { modes: ['barter'], items: ITEMS });
  const before = await ownRequest(d, me, id);
  assert.equal(before.editable, true);
  assert.equal(before.items.length, 2);
  const [rebar, cement] = before.items;
  assert.equal(rebar!.spec, 'سایز ۱۶');
  const { itemIds } = await updateOwnRequest(d, me, id, { modes: ['barter'], items: [{ needId: rebar!.needId, categoryId: 11, spec: 'سایز ۱۸', qty: '50', unit: 'تن' }, { categoryId: 55, spec: '۸ نفره', qty: '2', unit: 'دستگاه' }] });
  assert.equal(itemIds[0], rebar!.needId, 'the kept item keeps its id (and its photos)');
  const after = await ownRequest(d, me, id);
  assert.deepEqual(after.items.map((i) => [i.spec, i.qty]), [['سایز ۱۸', '50'], ['۸ نفره', '2']]);
  const dropped = await d.db.q.selectFrom('needs').select('status').where('id', '=', cement!.needId).executeTakeFirstOrThrow();
  assert.equal(dropped.status, 'dropped');

  const other = await c.w.portal(await c.w.party(['builder']));
  assert.equal((await caught(() => ownRequest(d, other, id)))!.name, 'NotFound');
  assert.equal((await caught(() => updateOwnRequest(d, other, id, { items: ITEMS })))!.name, 'NotFound');

  await takeRequest(d, c.broker, id);
  assert.equal((await ownRequest(d, me, id)).editable, false);
  assert.match((await caught(() => updateOwnRequest(d, me, id, { items: ITEMS })))!.message, /درخواست تغییر/);
});

test('a party takes off or replaces its own photo, with undo; never someone else\'s file or a contract file', async () => {
  const c = await cast();
  const d = c.w.deps;
  const me = await c.w.portal(c.builder);
  const id = await createRequest(d, me, { items: ITEMS.slice(0, 1) });
  const needId = (await ownRequest(d, me, id)).items[0]!.needId;
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
  const first = await storeDocument(d, me, { type: 'need', id: needId }, { name: 'a.jpg', mime: 'image/jpeg', data: jpg });
  const second = await storeDocument(d, me, { type: 'need', id: needId }, { name: 'b.jpg', mime: 'image/jpeg', data: jpg });
  await removeDocument(d, me, first, second);
  assert.deepEqual((await listDocuments(d, { type: 'need', id: needId }, me)).map((x) => x.id), [second], 'the replaced photo is hidden');
  await restoreDocument(d, me, first);
  assert.equal((await listDocuments(d, { type: 'need', id: needId }, me)).length, 2, 'undo brings it back');

  const byStaff = await storeDocument(d, c.broker, { type: 'need', id: needId }, { name: 'c.jpg', mime: 'image/jpeg', data: jpg });
  assert.match((await caught(() => removeDocument(d, me, byStaff)))!.message, /خودتان گذاشته‌اید/);
  const other = await c.w.portal(await c.w.party(['builder']));
  assert.equal((await caught(() => removeDocument(d, other, first)))!.name, 'NotFound');
});

test('a builder adds its own project and a supplier its own catalog item; both wait for another expert before any deal', async () => {
  const c = await cast();
  const d = c.w.deps;
  const builder = await c.w.portal(c.builder);
  const supplier = await c.w.portal(c.supplier);
  const p = await createProject(d, builder, { name: 'برج سرو', province: 'فارس', city: 'شیراز', lat: 29.61, lng: 52.53, builderPartyId: c.builder });
  const row = await d.db.q.selectFrom('projects').select(['review_status', 'province', 'lat_e6']).where('id', '=', p).executeTakeFirstOrThrow();
  assert.deepEqual([row.review_status, row.province, row.lat_e6], ['pending', 'فارس', 29_610_000]);
  assert.match((await caught(() => createProject(d, builder, { name: 'جای ناشناخته', province: 'آتلانتیس', builderPartyId: c.builder })))!.message, /استان/);
  assert.equal((await caught(() => createProject(d, builder, { name: 'پروژهٔ دیگری', builderPartyId: c.supplier })))!.name, 'NotFound', 'never for another party');

  const item = await createOffering(d, supplier, { supplierPartyId: c.supplier, categoryId: 11, kind: 'goods', unit: 'تن', cashPriceRials: 1000 });
  assert.equal((await caught(() => createOffering(d, builder, { supplierPartyId: c.builder, categoryId: 11, kind: 'goods', cashPriceRials: 1000 })))!.name, 'Forbidden', 'a builder has no catalog');
  const caseId = await barterCase(c);
  const dealId = (await dealOfCase(d, caseId))!.id;
  assert.match((await caught(() => addLeg(d, c.broker, dealId, { fromPartyId: c.supplier, toPartyId: c.builder, kind: 'goods', offeringId: item, valueRials: 1000 })))!.message, /هنوز کارشناس تأییدش نکرده/);

  const self = await c.w.staff(['broker'], 'کارشناس خودش');
  const staffItem = await createOffering(d, self, { supplierPartyId: c.supplier, categoryId: 2, kind: 'goods', cashPriceRials: 500 });
  assert.equal((await d.db.q.selectFrom('offerings').select('review_status').where('id', '=', staffItem).executeTakeFirstOrThrow()).review_status, 'ok', 'staff entries need no review');
  await reviewRow(d, c.broker, 'offering', item, true);
  await reviewRow(d, c.broker, 'project', p, false, 'پروانه را بفرستید');
  assert.equal((await d.db.q.selectFrom('projects').select('review_status').where('id', '=', p).executeTakeFirstOrThrow()).review_status, 'rejected');
  assert.match((await caught(() => reviewRow(d, c.broker, 'offering', item, true)))!.message, /قبلاً بررسی/);
});

test('the party home names one next step', async () => {
  const c = await cast();
  const d = c.w.deps;
  const lonely = await c.w.party(['builder']);
  const me = await c.w.portal(lonely);
  assert.equal((await portalHome(d, me)).next.kind, 'addProject');
  await createProject(d, me, { name: 'برج سرو', builderPartyId: lonely });
  assert.equal((await portalHome(d, me)).next.kind, 'firstRequest');
  await createRequest(d, me, { items: ITEMS.slice(0, 1) });
  assert.equal((await portalHome(d, me)).next.kind, 'waiting');
});

test('places: Fars and Shiraz first chosen, provinces and cities in population order; Neshan answers map onto the list', () => {
  assert.equal(PROVINCES[0]!.name, 'تهران');
  assert.equal(PROVINCES.length, 31);
  assert.deepEqual(citiesOf('فارس').slice(0, 3), ['شیراز', 'مرودشت', 'جهرم']);
  assert.equal(citiesOf('خراسان رضوی')[0], 'مشهد');
  assert.ok(citiesOf(DEFAULT_PROVINCE).includes(DEFAULT_CITY));
  assert.deepEqual(matchPlace('استان فارس', 'شهر شیراز'), { province: 'فارس', city: 'شیراز' });
  assert.deepEqual(matchPlace('استان فارس', 'روستای ناشناس'), { province: 'فارس', city: null });
  assert.deepEqual(matchPlace(undefined, 'مشهد'), { province: 'خراسان رضوی', city: 'مشهد' });
});

test('the Neshan key: only settings.write sets it, it is sealed and never shown or audited; the map goes through the server', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const party = await w.portal(await w.party(['builder']));
  const asked: string[] = [];
  w.deps.fetch = (async (url: URL | string, init?: RequestInit) => {
    asked.push(`${String(url)} ${JSON.stringify(init?.headers ?? {})}`);
    const u = new URL(String(url));
    if (u.pathname === '/v5/reverse') return new Response(JSON.stringify({ status: 'OK', state: 'استان فارس', city: 'شیراز', formatted_address: 'شیراز، بلوار چمران' }), { headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/v4/static') return new Response(Buffer.from([0x89, 0x50, 0x4e, 0x47]), { headers: { 'content-type': 'image/png' } });
    return new Response('{}', { status: 500 });
  }) as typeof fetch;
  assert.match((await caught(() => reversePlace(w.deps, party, 29.6, 52.5)))!.message, /نقشه در دسترس نیست/);
  assert.equal((await caught(() => setMapKey(w.deps, broker, 'service.abcdefgh1234')))!.name, 'Forbidden');
  await setMapKey(w.deps, w.admin, 'service.abcdefgh1234');
  const stored = await w.deps.db.q.selectFrom('app_settings').select('v').where('k', '=', 'neshan_service_key').executeTakeFirstOrThrow();
  assert.ok(!stored.v.includes('abcdefgh'), 'sealed');
  assert.deepEqual(await mapKeyStatus(w.deps, party), { on: true, last4: null });
  assert.deepEqual(await mapKeyStatus(w.deps, w.admin), { on: true, last4: '1234' });
  assert.deepEqual(await reversePlace(w.deps, party, 29.6, 52.5), { province: 'فارس', city: 'شیراز', address: 'شیراز، بلوار چمران' });
  assert.equal((await mapPicture(w.deps, party, 29.6, 52.5, 14, 600, 360)).type, 'image/png');
  assert.match((await caught(() => reversePlace(w.deps, party, 48.8, 2.3)))!.message, /ایران نیست/);
  assert.match((await caught(() => searchPlaces(w.deps, party, 'چمران', 29.6, 52.5)))!.message, /نقشه در دسترس نیست/, 'a Neshan error is not passed on');
  assert.ok(asked[0]!.includes('"Api-Key":"service.abcdefgh1234"') && asked[0]!.startsWith('https://api.neshan.org/v5/reverse'));
  const trail = JSON.stringify(await w.deps.db.q.selectFrom('audit_log').selectAll().where('action', 'like', 'settings.map%').execute());
  assert.ok(trail.includes('settings.map_key') && !trail.includes('abcdefgh'), 'audited without the key');
  await setMapKey(w.deps, w.admin, '');
  assert.equal((await mapKeyStatus(w.deps, w.admin)).on, false);
});
