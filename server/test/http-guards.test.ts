/**
 * Route guards: every named route is registered with a guard; a party user gets 404 on every staff route, a staff user gets 404 on
 * every portal route; a staff role without the permission gets 403; one full HTTP walk through a deal, evidence and the portal.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { serve, usernameOf } from './http-helpers.ts';
import { allPages, allRoutes } from '../src/http/router.ts';
import { API, PAGES, route, type ApiName, type PageName } from '../../shared/routes.ts';
import '../src/http/controllers/index.ts';
import { cast, toExecution } from './scenario.ts';

test('every route and page in the shared table is registered, and only sign-in, the brand files, the first-run page and contract verification are public', () => {
  const names = new Set(allRoutes().map((r) => r.name));
  assert.deepEqual((Object.keys(API) as ApiName[]).filter((n) => !names.has(n)), []);
  const pages = new Set(allPages().map((p) => p.name));
  assert.deepEqual((Object.keys(PAGES) as PageName[]).filter((n) => !pages.has(n)), []);
  assert.deepEqual(allRoutes().filter((r) => r.guard.kind === 'public').map((r) => r.name).sort(), ['auth.login', 'brand.font', 'brand.logo', 'contracts.verify', 'setup.complete', 'setup.status']); // contracts.verify: code → case number, version, status, SHA-256 only (0028)
  assert.deepEqual(allPages().filter((r) => r.guard.kind === 'public').map((r) => r.name).sort(), ['page.login', 'page.setup', 'page.verify']);
  for (const r of [...allRoutes(), ...allPages()]) assert.ok(['public', 'staff', 'party', 'auth'].includes(r.guard.kind), r.name);
});

test('pages: no session goes to sign-in, a party gets the not-found page on staff pages and staff on portal pages, Inertia visits get JSON', async () => {
  const w = await world();
  const party = await w.party(['supplier']);
  const portalUser = await w.portal(party);
  const broker = await w.staff(['broker']);
  const s = await serve(w);
  try {
    const anon = await fetch(`${s.base}/board/barter`, { redirect: 'manual' });
    assert.equal(anon.status, 303);
    assert.equal(anon.headers.get('location'), '/login');
    const anonX = await fetch(`${s.base}/board/barter`, { redirect: 'manual', headers: { 'X-Inertia': 'true' } });
    assert.equal(anonX.status, 409);
    assert.equal(anonX.headers.get('x-inertia-location'), '/login');
    const login = await fetch(`${s.base}/login`);
    assert.equal(login.status, 200);
    assert.match(await login.text(), /<script data-page="app" type="application\/json">\{"component":"Login"/);

    const p = s.client();
    await p.login(await usernameOf(w, portalUser.userId), 'password-12345');
    for (const pg of allPages().filter((x) => x.guard.kind === 'staff')) {
      const r = await p.call('GET', route(pg.name, { id: 1, kind: 'barter' }));
      assert.equal(r.status, 404, `${pg.name} answered ${r.status} to a portal user`);
    }
    const home = await p.call('GET', '/', undefined, { 'X-Inertia': 'true' });
    assert.equal(home.json.component, 'PortalHome');
    assert.equal(home.json.props.me.partyId, party);

    const st = s.client();
    await st.login(await usernameOf(w, broker.userId), 'password-12345');
    for (const pg of allPages().filter((x) => x.guard.kind === 'party')) {
      const r = await st.call('GET', route(pg.name, { id: 1 }));
      assert.equal(r.status, 404, `${pg.name} answered ${r.status} to staff`);
    }
    const board = await st.call('GET', '/board/barter', undefined, { 'X-Inertia': 'true' });
    assert.equal(board.json.component, 'Board');
    assert.ok(Array.isArray(board.json.props.data.phases));
    const stale = await st.call('GET', '/board/barter', undefined, { 'X-Inertia': 'true', 'X-Inertia-Version': 'old' });
    assert.equal(stale.status, 409);
    assert.equal((await st.call('GET', '/login', undefined, { 'X-Inertia': 'true' })).status, 409, 'signed in: the sign-in page sends home');
  } finally {
    await s.close();
  }
});

test('a portal user gets 404 on every staff route, a staff user 404 on every portal route', async () => {
  const w = await world();
  const party = await w.party(['supplier']);
  const portalUser = await w.portal(party);
  const broker = await w.staff(['broker']);
  const s = await serve(w);
  try {
    const p = s.client();
    await p.login(await usernameOf(w, portalUser.userId), 'password-12345');
    for (const r of allRoutes().filter((x) => x.guard.kind === 'staff')) {
      const path = route(r.name, { id: 1, kind: 'barter' });
      const res = await p.call(r.method, path, r.method === 'POST' ? {} : undefined);
      assert.equal(res.status, 404, `${r.name} answered ${res.status} to a portal user`);
    }
    const st = s.client();
    await st.login(await usernameOf(w, broker.userId), 'password-12345');
    for (const r of allRoutes().filter((x) => x.guard.kind === 'party')) {
      const res = await st.call(r.method, route(r.name, { id: 1 }), r.method === 'POST' ? {} : undefined);
      assert.equal(res.status, 404, `${r.name} answered ${res.status} to staff`);
    }
    // a staff role without the permission: 403 with a plain message
    const res = await st.call('GET', '/api/ledger');
    assert.equal(res.status, 403);
    assert.match(res.json.message, /اجازه/);
  } finally {
    await s.close();
  }
});

test('HTTP walk: deal page, evidence from the portal, review, portal case, export download', async () => {
  const c = await cast();
  const { caseId } = await toExecution(c);
  const supplierUser = await c.w.portal(c.supplier);
  const s = await serve(c.w);
  try {
    const staff = s.client();
    await staff.login(await usernameOf(c.w, c.broker.userId), 'password-12345');
    const deal = await staff.call('GET', `/api/cases/${caseId}/deal`);
    assert.equal(deal.status, 200);
    assert.equal(deal.json.balance.balanced, true);
    assert.equal(deal.json.contracts[0].status, 'signed');
    const obl = await staff.call('GET', `/api/cases/${caseId}/obligations`);
    const goods = obl.json.obligations.find((o: { kind: string }) => o.kind === 'deliver_goods');

    const portal = s.client();
    await portal.login(await usernameOf(c.w, supplierUser.userId), 'password-12345');
    const up = await portal.call('POST', '/api/documents', { ownerType: 'obligation', ownerId: goods.id, name: 'b.jpg', mime: 'image/jpeg', base64: Buffer.from([0xff, 0xd8, 0xff, 9]).toString('base64') });
    assert.equal(up.status, 200);
    const ev = { clientKey: 'offline-1234567890', documentId: up.json.id, note: 'بارنامه' };
    const e1 = await portal.call('POST', `/api/obligations/${goods.id}/evidence`, ev, { 'Idempotency-Key': 'a1' });
    const e2 = await portal.call('POST', `/api/obligations/${goods.id}/evidence`, ev, { 'Idempotency-Key': 'a2' });
    assert.equal(e1.json.id, e2.json.id);

    const insp = s.client();
    await insp.login(await usernameOf(c.w, c.inspector1.userId), 'password-12345');
    const queue = await insp.call('GET', '/api/inspections');
    assert.equal(queue.json.filter((o: { canReview: boolean }) => o.canReview).length, 1);
    const rv = await insp.call('POST', `/api/obligations/${goods.id}/review`, { decision: 'accept' });
    assert.equal(rv.status, 200);

    const pc = await portal.call('GET', `/api/portal/cases/${caseId}`);
    assert.equal(pc.json.obligations.find((o: { id: number }) => o.id === goods.id).state, 'accepted');
    const other = await portal.call('GET', `/api/portal/cases/${caseId + 999}`);
    assert.equal(other.status, 404);
    const exp = await fetch(`${s.base}/api/portal/export`);
    assert.equal(exp.status, 401, 'the export needs a session');
    const exp2 = await portal.call('GET', '/api/portal/export');
    assert.equal(exp2.json.party.id, c.supplier);
  } finally {
    await s.close();
  }
});
