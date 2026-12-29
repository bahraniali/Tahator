/**
 * Settings → «به‌روزرسانی» in the app: admin only; a request names a version the updater verified; one at a time; a queued request
 * can be cancelled; the upload is stored for the updater (raw body over HTTP) and nothing is unpacked or run by the app.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { caught, world } from './helpers.ts';
import { serve, usernameOf } from './http-helpers.ts';
import { cancelRequest, requestDomain, requestInstall, requestRollback, updatesOverview } from '../src/domain/system/updates.ts';
import { emptyState } from '../../deploy/updater/updater-core.mjs';

function withState(dir: string, patch: object) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ ...emptyState(), checkedAt: '2026-12-07T12:00:00Z', ...patch }));
}

test('only the system manager; a request needs a verified version, waits alone in the queue and can be taken back', async () => {
  const w = await world();
  const dir = mkdtempSync(join(tmpdir(), 'upd-app-'));
  w.deps.updateDir = dir;
  const broker = await w.staff(['broker']);
  assert.equal((await caught(() => updatesOverview(w.deps, broker)))?.name, 'Forbidden');
  assert.equal(updatesOverview(w.deps, w.admin).configured, false);
  assert.match((await caught(() => requestInstall(w.deps, w.admin, '1.0.0')))!.message, /راه نیفتاده/);

  withState(dir, {
    running: { version: '1.0.0', slot: 'blue', since: 'x' },
    available: [{ version: '1.1.0', notes: 'تازه‌ها', source: 'github', verifiedAt: 'x', migrations: [] }, { version: '1.0.0', notes: '', source: 'github', verifiedAt: 'x', migrations: [] }],
  });
  assert.match((await caught(() => requestInstall(w.deps, w.admin, '9.0.0')))!.message, /تأیید نشده/);
  assert.match((await caught(() => requestInstall(w.deps, w.admin, '1.0.0')))!.message, /در حال اجرا/);
  assert.match((await caught(() => requestRollback(w.deps, w.admin)))!.message, /نسخهٔ قبلی/);
  const r = await requestInstall(w.deps, w.admin, '1.1.0');
  const files = readdirSync(join(dir, 'requests'));
  assert.equal(files.length, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'requests', files[0]!), 'utf8')).version, '1.1.0');
  assert.match((await caught(() => requestInstall(w.deps, w.admin, '1.1.0')))!.message, /در صف/);
  assert.equal(updatesOverview(w.deps, w.admin).pending.length, 1);
  await cancelRequest(w.deps, w.admin, r.id);
  assert.deepEqual(readdirSync(join(dir, 'requests')), []);
  assert.equal((await caught(() => cancelRequest(w.deps, w.admin, r.id)))?.name, 'NotFound');
  const audits = await w.deps.db.q.selectFrom('audit_log').select('action').where('action', 'like', 'update.%').execute();
  assert.deepEqual(audits.map((a) => a.action), ['update.request', 'update.cancel']);
});

test('HTTP: the upload is stored as sent for the updater; a wrong name is refused; a broker gets 403', async () => {
  const w = await world();
  const dir = mkdtempSync(join(tmpdir(), 'upd-http-'));
  w.deps.updateDir = dir;
  const broker = await w.staff(['broker']);
  const s = await serve(w);
  try {
    const a = s.client();
    await a.login(await usernameOf(w, w.admin.userId), 'admin-password-1');
    const empty = await fetch(`${s.base}/api/settings/updates/upload`, { method: 'POST', headers: { ...a.headers(), 'X-File-Name': 'tahator-1.2.0.release' } });
    assert.equal(empty.status, 422, 'an empty body is refused');
    const r = await fetch(`${s.base}/api/settings/updates/upload`, { method: 'POST', body: Buffer.from('release bytes'), headers: { ...a.headers(), 'X-File-Name': 'tahator-1.2.0.release', 'Content-Type': 'application/octet-stream' } });
    assert.equal(r.status, 200);
    const inbox = readdirSync(join(dir, 'inbox'));
    assert.equal(inbox.length, 1);
    assert.equal(readFileSync(join(dir, 'inbox', inbox[0]!), 'utf8'), 'release bytes');
    const bad = await fetch(`${s.base}/api/settings/updates/upload`, { method: 'POST', body: Buffer.from('x'), headers: { ...a.headers(), 'X-File-Name': 'run.sh' } });
    assert.equal(bad.status, 422);
    const page = await a.call('GET', '/settings/updates', undefined, { 'X-Inertia': 'true' });
    assert.equal(page.json.component, 'Updates');
    const b = s.client();
    await b.login(await usernameOf(w, broker.userId), 'password-12345');
    assert.equal((await b.call('GET', '/api/settings/updates')).status, 403);
  } finally {
    await s.close();
  }
});

test('the page shows the backup, restore drill and heartbeat reports, and a broken report as missing', async () => {
  const w = await world();
  const dir = mkdtempSync(join(tmpdir(), 'upd-checks-'));
  w.deps.updateDir = dir;
  withState(dir, {});
  assert.deepEqual(updatesOverview(w.deps, w.admin).checks, { backup: null, drill: null, heartbeat: null });
  writeFileSync(join(dir, 'backup.json'), '{"ok":true,"at":"2026-12-07T00:00:00Z","reason":"nightly","kb":2048}');
  writeFileSync(join(dir, 'heartbeat.json'), '{"ok":false,"at":"2026-12-07T00:05:00Z","problems":"دیسک تقریباً پر است"}');
  writeFileSync(join(dir, 'restore-drill.json'), 'not json');
  const c = updatesOverview(w.deps, w.admin).checks;
  assert.equal(c.backup?.kb, 2048);
  assert.equal(c.heartbeat?.ok, false);
  assert.equal(c.drill, null);
});

test('domain: admin only, a clean name is queued for the updater and audited; what tahator-domain reported is shown', async () => {
  const w = await world();
  const dir = mkdtempSync(join(tmpdir(), 'upd-dom-'));
  w.deps.updateDir = dir;
  const broker = await w.staff(['broker']);
  assert.equal((await caught(() => requestDomain(w.deps, broker, 'pollll.ir')))?.name, 'Forbidden');
  assert.match((await caught(() => requestDomain(w.deps, w.admin, 'pollll.ir')))!.message, /راه نیفتاده/);
  withState(dir, { running: { version: '1.0.0', slot: 'blue', since: 'x' } });
  for (const bad of ['', 'pollll', 'a b.ir', 'pollll.ir;reboot', '-x.ir', 'x..ir', '$(id).ir']) {
    assert.match((await caught(() => requestDomain(w.deps, w.admin, bad)))!.message, /مثل example\.ir/, bad);
  }
  const r = await requestDomain(w.deps, w.admin, ' https://PoLLLL.ir/ ');
  assert.equal(r.domain, 'pollll.ir');
  const files = readdirSync(join(dir, 'requests'));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'requests', files[0]!), 'utf8')), { ...r });
  assert.equal(updatesOverview(w.deps, w.admin).pending[0]?.action, 'domain');
  assert.match((await caught(() => requestDomain(w.deps, w.admin, 'pollll.ir')))!.message, /در صف/);
  assert.equal(updatesOverview(w.deps, w.admin).domain, null);
  writeFileSync(join(dir, 'domain.json'), JSON.stringify({ ok: true, at: '2026-12-29T22:00:00Z', domain: 'pollll.ir', ip: '62.3.41.30', detail: 'گواهی گرفته شد', expires: '2027-03-29T22:00:00Z' }));
  assert.equal(updatesOverview(w.deps, w.admin).domain?.ok, true);
  const audits = await w.deps.db.q.selectFrom('audit_log').select(['action', 'meta']).where('action', '=', 'update.request').execute();
  assert.equal(audits.length, 1);
  assert.match(String(audits[0]!.meta), /pollll\.ir/);
});
