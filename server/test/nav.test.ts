/**
 * Menu counts and first pages: the badges equal the lists the pages show, a party gets no staff counts,
 * the system manager lands on the dashboard and still reaches «امروز» at /today.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { serve, usernameOf } from './http-helpers.ts';
import { navCounts } from '../src/domain/board/navCounts.ts';
import { todayInbox } from '../src/domain/board/inbox.ts';
import { createRequest } from '../src/domain/requests/requests.ts';

test('counts match the lists, and a party sees only its unread notices', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  const party = await w.party(['builder']);
  const before = await navCounts(w.deps, broker);
  assert.equal(before.today, (await todayInbox(w.deps, broker)).length);
  assert.equal(typeof before.review, 'number', 'the case expert approves evidence too (0041), so it gets a count');
  // a request from the portal waits for review and is counted; one the expert files is already in progress (0043)
  await createRequest(w.deps, await w.portal(party), { direction: 'need', category: 'آسانسور', title: 'آسانسور برج', urgency: 'soon' });
  assert.equal((await navCounts(w.deps, broker)).requests, (before.requests ?? 0) + 1);
  await createRequest(w.deps, broker, { partyId: party, direction: 'need', category: 'آسانسور', title: 'آسانسور دوم' });
  assert.equal((await navCounts(w.deps, broker)).requests, (before.requests ?? 0) + 1);
  assert.deepEqual(await navCounts(w.deps, await w.portal(party)), { notifications: 0 }, 'a party sees only its own unread notices, no staff counts');
  const inspector = await w.staff(['inspector']);
  assert.equal(typeof (await navCounts(w.deps, inspector)).review, 'number');
});

test('the system manager lands on the dashboard; other staff on «امروز»', async () => {
  const w = await world();
  const s = await serve(w);
  try {
    const admin = s.client();
    await admin.login(await usernameOf(w, w.admin.userId), 'admin-password-1');
    const home = await admin.call('GET', '/', undefined, { 'X-Inertia': 'true' });
    assert.equal(home.json.component, 'Reports');
    assert.equal((await admin.call('GET', '/today', undefined, { 'X-Inertia': 'true' })).json.component, 'Today');
    const broker = await w.staff(['broker']);
    const b = s.client();
    await b.login(await usernameOf(w, broker.userId), 'password-12345');
    assert.equal((await b.call('GET', '/', undefined, { 'X-Inertia': 'true' })).json.component, 'Today');
    assert.equal((await b.call('GET', '/api/nav/counts')).status, 200);
  } finally {
    await s.close();
  }
});
