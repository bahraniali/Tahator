/**
 * HTTP: sign-in, CSRF, idempotency keys, error shapes, health, and that portal users never reach staff routes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { serve, usernameOf } from './http-helpers.ts';

test('sign-in, CSRF and idempotent create', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const s = await serve(w);
  try {
    const c = s.client();
    assert.equal((await c.call('GET', '/api/me')).status, 401);
    await c.login(await usernameOf(w, broker.userId), 'password-12345');
    const me = await c.call('GET', '/api/me');
    assert.equal(me.json.roles[0], 'broker');
    const bad = await fetch(`${s.base}/api/parties`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(bad.status, 401);
    const key = 'k-123';
    const body = { kind: 'company', name: 'نمای سنگ کوه', roles: ['supplier'] };
    const r1 = await c.call('POST', '/api/parties', body, { 'Idempotency-Key': key });
    const r2 = await c.call('POST', '/api/parties', body, { 'Idempotency-Key': key });
    assert.equal(r1.status, 200);
    assert.equal(r1.json.id, r2.json.id);
    assert.equal((await w.deps.db.get<{ n: number }>("SELECT COUNT(*) n FROM parties WHERE name = 'نمای سنگ کوه'"))!.n, 1);
    const invalid = await c.call('POST', '/api/parties', { kind: 'person', name: 'ک', roles: [] });
    assert.equal(invalid.status, 422);
    assert.ok(invalid.json.errors.name);
  } finally {
    await s.close();
  }
});

test('wrong CSRF token is refused', async () => {
  const w = await world();
  const s = await serve(w);
  try {
    const c = s.client();
    await c.login(await usernameOf(w, w.admin.userId), 'admin-password-1');
    const r = await c.call('POST', '/api/parties', { kind: 'company', name: 'x y', roles: ['supplier'] }, { 'X-CSRF-Token': 'forged' });
    assert.equal(r.status, 403);
  } finally {
    await s.close();
  }
});

test('portal user gets 404 on staff routes; health and up answer', async () => {
  const w = await world();
  const pid = await w.party(['supplier']);
  const portal = await w.portal(pid);
  const s = await serve(w);
  try {
    const c = s.client();
    await c.login(await usernameOf(w, portal.userId), 'password-12345');
    assert.equal((await c.call('GET', '/api/parties')).status, 404);
    assert.equal((await c.call('GET', '/api/board/barter')).status, 404);
    const up = await fetch(`${s.base}/up`);
    assert.equal(up.status, 200);
    assert.ok(up.headers.get('x-app-version'));
    assert.equal(up.headers.get('x-frame-options'), 'DENY');
    const h = (await (await fetch(`${s.base}/health`)).json()) as { database: boolean };
    assert.equal(h.database, true);
  } finally {
    await s.close();
  }
});
