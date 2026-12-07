/**
 * First run on a new server: only with the one-time code from the server, Persian digits accepted, ten wrong codes destroy it,
 * a used code is gone, the owner is signed in as admin, and once the company exists the page and the action refuse.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { caught, emptyWorld, type World } from './helpers.ts';
import { serve } from './http-helpers.ts';
import { completeFirstRun, firstRunStatus, MAX_SETUP_TRIES } from '../src/domain/system/firstRun.ts';
import { isBootstrapped } from '../src/domain/auth/auth.ts';

const input = { companyName: 'ساختمانی نمونه', displayName: 'مالک', username: 'owner', password: 'a-long-password-1' };

test('the code is needed, wrong codes are counted and destroy it at ten, a used code is deleted', async () => {
  const { deps, dir } = await emptyWorld();
  assert.deepEqual(await firstRunStatus(deps), { needed: true, codeReady: false });
  assert.equal((await caught(() => completeFirstRun(deps, { ...input, code: '12345678' })))?.message.includes('روی سرور نیست'), true);

  writeFileSync(join(dir, 'setup-code'), '48213075\n');
  assert.deepEqual(await firstRunStatus(deps), { needed: true, codeReady: true });
  for (let i = 1; i < MAX_SETUP_TRIES; i++) assert.match((await caught(() => completeFirstRun(deps, { ...input, code: '00000000' })))!.message, /درست نیست/);
  assert.match((await caught(() => completeFirstRun(deps, { ...input, code: '00000000' })))!.message, /از کار افتاد/);
  assert.equal(existsSync(join(dir, 'setup-code')), false);

  writeFileSync(join(dir, 'setup-code'), '48213075\n');
  assert.match((await caught(() => completeFirstRun(deps, { ...input, code: '۴۸۲۱۳۰۷۵', password: 'short' })))!.message, /۱۰ نویسه/);
  assert.equal(await isBootstrapped(deps), false, 'nothing is made when a field is wrong');
  const r = await completeFirstRun(deps, { ...input, code: '۴۸۲ ۱۳۰ ۷۵' });
  assert.ok(r.token && r.csrf);
  assert.equal(existsSync(join(dir, 'setup-code')), false, 'a used code is deleted');
  assert.deepEqual(await firstRunStatus(deps), { needed: false, codeReady: false });

  writeFileSync(join(dir, 'setup-code'), '11112222');
  assert.match((await caught(() => completeFirstRun(deps, { ...input, code: '11112222', username: 'second' })))!.message, /قبلاً راه‌اندازی/);
});

test('over HTTP: the page shows the form, the action signs the owner in as admin, then the page points to sign-in', async () => {
  const e = await emptyWorld();
  writeFileSync(join(e.dir, 'setup-code'), '90817263');
  const s = await serve({ deps: e.deps } as World);
  try {
    const login = await (await fetch(`${s.base}/login`)).text();
    assert.match(login, /"firstRun":true/);
    const page = await (await fetch(`${s.base}/setup`)).text();
    assert.match(page, /"component":"Setup".*"needed":true,"codeReady":true/);
    const c = s.client();
    const r = await c.call('POST', '/api/setup', { ...input, code: '90817263' });
    assert.equal(r.status, 200);
    const me = await c.call('GET', '/api/me');
    assert.equal(me.status, 200);
    assert.equal(me.json.name, 'مالک');
    assert.ok(me.json.permissions.includes('system.update'), 'the owner is the admin');
    const again = await s.client().call('POST', '/api/setup', { ...input, code: '90817263', username: 'other' });
    assert.equal(again.status, 422);
    const after = await (await fetch(`${s.base}/setup`)).text();
    assert.match(after, /"needed":false/);
  } finally {
    await s.close();
  }
});
