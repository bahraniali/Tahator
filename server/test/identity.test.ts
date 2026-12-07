/**
 * Settings → «ظاهر», identity: only the system manager changes the name, logo and font (audited); files are checked by their bytes,
 * sealed on disk and served on the public brand routes with long caching; /theme.css carries the chosen font; every page carries the brand.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { caught, world } from './helpers.ts';
import { serve, usernameOf } from './http-helpers.ts';
import { brandInfo, identity, logoFile, removeCustomFont, removeLogo, setCompanyName, setFont, setFontFile, setLogo } from '../src/domain/system/identity.ts';
import { themeCss } from '../src/domain/system/appearance.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-png-body')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const WOFF2 = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(40, 1)]);

test('only the system manager changes the name; bad names are refused; the change is audited', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  assert.equal((await brandInfo(w.deps)).name, 'مجموعه آزمون', 'the name typed at first run');
  assert.equal((await caught(() => setCompanyName(w.deps, broker, 'نام تازه')))?.name, 'Forbidden');
  assert.match((await caught(() => setCompanyName(w.deps, w.admin, 'ا')))!.message, /۲ تا ۴۰/);
  assert.match((await caught(() => setCompanyName(w.deps, w.admin, 'نام<script>')))!.message, /نشانه/);
  await setCompanyName(w.deps, w.admin, '  گروه   ساختمانی نارون ');
  assert.equal((await brandInfo(w.deps)).name, 'گروه ساختمانی نارون');
  const a = await w.deps.db.q.selectFrom('audit_log').select('meta').where('action', '=', 'settings.company_name').executeTakeFirstOrThrow();
  assert.deepEqual(JSON.parse(String(a.meta)), { from: 'مجموعه آزمون', to: 'گروه ساختمانی نارون' });
});

test('a logo is checked by its bytes (no SVG), sealed on disk, and can be taken away', async () => {
  const w = await world();
  assert.match((await caught(() => setLogo(w.deps, w.admin, SVG)))!.message, /PNG/);
  assert.match((await caught(() => setLogo(w.deps, w.admin, Buffer.alloc(600 * 1024, 0x89))))!.message, /۵۱۲/);
  const finance = await w.staff(['finance']);
  assert.equal((await caught(() => setLogo(w.deps, finance, PNG)))?.name, 'Forbidden');
  const r = await setLogo(w.deps, w.admin, PNG);
  assert.match(r.logo, /^\/api\/brand\/logo\?v=[a-f0-9]{12}$/);
  const files = readdirSync(join(w.deps.dataDir, 'brand'));
  assert.equal(files.length, 1);
  assert.ok(!readFileSync(join(w.deps.dataDir, 'brand', files[0]!)).includes(Buffer.from('fake-png-body')), 'stored sealed');
  assert.deepEqual(await logoFile(w.deps), { mime: 'image/png', data: PNG });
  await removeLogo(w.deps, w.admin);
  assert.equal((await brandInfo(w.deps)).logo, null);
  assert.equal((await caught(() => logoFile(w.deps)))?.name, 'NotFound');
});

test('fonts: a ready font changes the family in /theme.css; an own font needs its normal weight first and goes back to the default when removed', async () => {
  const w = await world();
  assert.match(await themeCss(w.deps, '1.0.0'), /^@import url\("\/fonts\/fonts.css\?v=1.0.0"\);[\s\S]*--font-sans:"Vazirmatn"/);
  assert.match((await caught(() => setFont(w.deps, w.admin, 'comic"}body{')))!.message, /فهرست/);
  await setFont(w.deps, w.admin, 'estedad');
  assert.match(await themeCss(w.deps), /--font-sans:"T Estedad"/);

  assert.match((await caught(() => setFont(w.deps, w.admin, 'custom')))!.message, /معمولی/);
  assert.match((await caught(() => setFontFile(w.deps, w.admin, '700', PNG)))!.message, /WOFF2/);
  assert.equal((await caught(() => setFontFile(w.deps, w.admin, '450', WOFF2)))?.name, 'NotFound');
  await setFontFile(w.deps, w.admin, '400', WOFF2);
  await setFontFile(w.deps, w.admin, '700', WOFF2);
  await setFont(w.deps, w.admin, 'custom');
  const css = await themeCss(w.deps);
  assert.match(css, /font-family:"T Custom";font-style:normal;font-weight:400;font-display:swap;src:url\("\/api\/brand\/font\/400\?v=[a-f0-9]{12}"\) format\("woff2"\)/);
  assert.match(css, /font-weight:700/);
  assert.doesNotMatch(css, /font-weight:500/);
  assert.match(css, /--font-sans:"T Custom"/);
  const id = await identity(w.deps, w.admin);
  assert.equal(id.font, 'custom');
  assert.deepEqual(id.custom.map((c) => c.uploaded), [true, false, false, true]);

  await removeCustomFont(w.deps, w.admin);
  assert.equal((await identity(w.deps, w.admin)).font, 'vazirmatn');
  assert.match(await themeCss(w.deps), /--font-sans:"Vazirmatn"/);
});

test('brand files are public with long caching, uploads need the permission, and every page carries the brand', async () => {
  const w = await world();
  const s = await serve(w);
  try {
    assert.equal((await fetch(`${s.base}/api/brand/logo`)).status, 404);
    const c = s.client();
    await c.login(await usernameOf(w, w.admin.userId), 'admin-password-1');
    const up = await fetch(`${s.base}/api/settings/appearance/logo`, { method: 'POST', headers: { ...c.headers(), 'Content-Type': 'application/octet-stream', 'Idempotency-Key': crypto.randomUUID() }, body: PNG });
    assert.equal(up.status, 200);
    const logo = await fetch(`${s.base}${((await up.json()) as { logo: string }).logo}`);
    assert.equal(logo.headers.get('content-type'), 'image/png');
    assert.equal(logo.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(logo.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await logo.arrayBuffer()), PNG);

    const broker = s.client();
    await broker.login(await usernameOf(w, (await w.staff(['broker'])).userId), 'password-12345');
    const denied = await fetch(`${s.base}/api/settings/appearance/font/400`, { method: 'POST', headers: { ...broker.headers(), 'Content-Type': 'application/octet-stream', 'Idempotency-Key': crypto.randomUUID() }, body: WOFF2 });
    assert.equal(denied.status, 403);

    const page = (await (await fetch(`${s.base}/login`, { headers: { 'X-Inertia': 'true' } })).json()) as { props: { brand: { name: string; logo: string } } };
    assert.equal(page.props.brand.name, 'مجموعه آزمون');
    assert.match(page.props.brand.logo, /^\/api\/brand\/logo\?v=/);
  } finally {
    await s.close();
  }
});
