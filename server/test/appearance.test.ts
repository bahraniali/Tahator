/**
 * Settings → «ظاهر»: every ready colour passes 4.5:1 contrast by day and by night; only the system manager changes it (audited);
 * /theme.css carries the chosen colour; the first page load carries the person's day/night choice and the stylesheet link.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caught, world } from './helpers.ts';
import { serve, usernameOf } from './http-helpers.ts';
import { appearance, setBrand, themeCss } from '../src/domain/system/appearance.ts';
import { BRAND_PRESETS, brandVars, SURFACES } from '../../shared/theme.ts';

function lum(h: string): number {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

test('every ready colour reads at 4.5:1 by day and by night (on the surface, on its soft tint, and text on a button)', () => {
  for (const p of BRAND_PRESETS) {
    const v = brandVars(p);
    for (const mode of ['light', 'dark'] as const) {
      const s = SURFACES[mode];
      for (const [what, a, b] of [['on surface', v[mode].brand, s.surface], ['on page', v[mode].brand, s.bg], ['on soft', v[mode].brand, v[mode].soft], ['button text', v[mode].onBrand, v[mode].brand]] as const) {
        assert.ok(contrast(a, b) >= 4.5, `${p.key} ${mode} ${what}: ${contrast(a, b).toFixed(2)}`);
      }
    }
  }
});

test('the edge of a field stands out at 3:1 from every surface it sits on, by day and in both places the night is written', () => {
  const css = readFileSync(new URL('../../client/src/app.css', import.meta.url), 'utf8');
  const all = (name: string) => [...css.matchAll(new RegExp(`--t-${name}: (#[0-9a-f]{6});`, 'g'))].map((m) => m[1]!);
  const field = all('field');
  assert.equal(field.length, 3);
  for (const on of ['surface', 'bg', 'sunken']) {
    all(on).forEach((c, i) => assert.ok(contrast(field[i]!, c) >= 3, `field on ${on} (${i}): ${contrast(field[i]!, c).toFixed(2)}`));
  }
});

test('only the system manager changes the colour; the stylesheet follows; a made-up value is refused', async () => {
  const w = await world();
  const broker = await w.staff(['broker']);
  assert.equal((await appearance(w.deps, w.admin)).brand, 'lime');
  assert.equal((await appearance(w.deps, broker)).canEdit, false);
  assert.equal((await caught(() => setBrand(w.deps, broker, 'teal')))?.name, 'Forbidden');
  assert.match((await caught(() => setBrand(w.deps, w.admin, '#ff0000;}body{display:none')))!.message, /فهرست/);
  await setBrand(w.deps, w.admin, 'teal');
  assert.equal((await appearance(w.deps, broker)).brand, 'teal');
  const css = await themeCss(w.deps);
  assert.match(css, /--t-brand:#0a6f62/);
  assert.match(css, /\[data-theme="dark"\]\{--t-brand:#5fd3c0/);
  const a = await w.deps.db.q.selectFrom('audit_log').select('meta').where('action', '=', 'settings.brand').executeTakeFirstOrThrow();
  assert.deepEqual(JSON.parse(String(a.meta)), { from: 'lime', to: 'teal' });
});

test('the first page load carries the night choice from the cookie and the colour stylesheet', async () => {
  const w = await world();
  const s = await serve(w);
  try {
    const plain = await (await fetch(`${s.base}/login`)).text();
    assert.match(plain, /data-theme="dark"/, 'night until the person chooses');
    const phone = await (await fetch(`${s.base}/login`, { headers: { Cookie: 'tahator_theme=system' } })).text();
    assert.doesNotMatch(phone, /data-theme=/);
    const day = await (await fetch(`${s.base}/login`, { headers: { Cookie: 'tahator_theme=light' } })).text();
    assert.match(day, /data-theme="light"/);
    const night = await (await fetch(`${s.base}/login`, { headers: { Cookie: 'x=1; tahator_theme=dark' } })).text();
    assert.match(night, /<html lang="fa" dir="rtl" data-theme="dark"/);
    const bad = await (await fetch(`${s.base}/login`, { headers: { Cookie: 'tahator_theme="><script>' } })).text();
    assert.match(bad, /data-theme="dark"/);
    assert.doesNotMatch(bad, /<script>"/);
    assert.match(plain, /<link rel="stylesheet" href="\/theme.css">/);
    const css = await fetch(`${s.base}/theme.css`);
    assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
    const c = s.client();
    await c.login(await usernameOf(w, w.admin.userId), 'admin-password-1');
    assert.equal((await c.call('POST', '/api/settings/appearance/brand', { brand: 'purple' }, { 'Idempotency-Key': crypto.randomUUID() })).status, 200);
    assert.match(await (await fetch(`${s.base}/theme.css`)).text(), /#8a2fa8/);
  } finally {
    await s.close();
  }
});
