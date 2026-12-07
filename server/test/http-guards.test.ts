/**
 * Route guards: every named route is registered with a guard; a party user gets 404 on every staff route, a staff user gets 404 on
 * every portal route; a staff role without the permission gets 403; one full HTTP walk through a deal, evidence and the portal.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { serve, usernameOf } from './http-helpers.ts';
import { allRoutes } from '../src/http/router.ts';
import { ROUTES, route, type RouteName } from '../../shared/routes.ts';
import '../src/http/controllers/index.ts';
import { cast, toExecution } from './scenario.ts';

test('every route in the shared table is registered, and only sign-in is public', () => {
  const names = new Set(allRoutes().map((r) => r.name));
  const missing = (Object.keys(ROUTES) as RouteName[]).filter((n) => !names.has(n));
  assert.deepEqual(missing, []);
  assert.deepEqual(allRoutes().filter((r) => r.guard.kind === 'public').map((r) => r.name), ['auth.login']);
  for (const r of allRoutes()) assert.ok(['public', 'staff', 'party', 'auth'].includes(r.guard.kind), r.name);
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
