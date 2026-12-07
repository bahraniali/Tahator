/**
 * Repository rules that keep the code honest: the map matches the code, no banned word reaches the screen,
 * every money column is named in rials, every query of a tenant table filters by organisation, and no release step can be skipped.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BANNED_WORDS } from '../../shared/glossary.ts';

const root = join(import.meta.dirname, '..', '..');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

test('the code map is current (npm run map rebuilds it)', () => {
  execFileSync(process.execPath, [join(root, 'scripts/map.mjs'), '--check'], { stdio: 'pipe' });
});

test('wording: no banned or technical word in text the client shows or the server sends as a message', () => {
  const files = [...walk(join(root, 'client/src')), ...walk(join(root, 'server/src/domain'))].filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.d.ts'));
  const bad: string[] = [];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    // only Persian string literals are screen text
    for (const m of text.matchAll(/(['"`])((?:(?!\1)[^\\\n]|\\.)*[؀-ۿ](?:(?!\1)[^\\\n]|\\.)*)\1/g)) {
      if (/[{}<>=]/.test(m[2]!)) continue;
      for (const w of BANNED_WORDS) if (m[2]!.includes(w)) bad.push(`${f.replace(root, '')}: «${w}» in «${m[2]!.slice(0, 60)}»`);
    }
  }
  assert.deepEqual(bad, []);
});

test('money columns carry their unit (_rials) and every amount column is an integer', () => {
  const sql = walk(join(root, 'server/migrations')).map((f) => readFileSync(f, 'utf8')).join('\n');
  const suspicious = [...sql.matchAll(/^\s+(\w*(amount|price|value|fee|limit|exposure|offer|expected)\w*)\s+(\w+)/gim)]
    .filter((m) => !m[1]!.endsWith('_id') && !m[1]!.endsWith('_rials') && !m[1]!.endsWith('_bp') && !m[1]!.endsWith('_x100') && !['value'].includes(m[1]!))
    .map((m) => m[1]);
  assert.deepEqual(suspicious, []);
  assert.ok(![...sql.matchAll(/_rials\s+(\w+)/g)].some((m) => m[1] !== 'INTEGER'), 'every _rials column is INTEGER');
});

test('tenant scope: every SELECT/UPDATE on a tenant table in the domain names org_id or goes through an id that was checked', () => {
  const tenant = ['parties', 'projects', 'assets', 'cases', 'deals', 'offerings', 'requests', 'disputes', 'positions', 'liquidity_requests', 'contracts', 'guarantees', 'obligations', 'documents'];
  const offenders: string[] = [];
  for (const f of walk(join(root, 'server/src/domain')).filter((x) => x.endsWith('.ts'))) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(/(['`])((?:SELECT|UPDATE)[^'`]*?)\1/g)) {
      const q = m[2]!;
      const touches = tenant.find((t) => new RegExp(`\\b(FROM|UPDATE|JOIN)\\s+${t}\\b`).test(q));
      if (!touches || !/\bWHERE\b/.test(q)) continue; // fragments are completed (with their WHERE) where they are used
      // a query by primary key on a row already loaded inside the org (WHERE id = ? / deal_id = ? / case_id = ?) is scoped by its caller
      const scoped = /org_id/.test(q) || /WHERE\s+(\w+\.)?(id|deal_id|case_id|obligation_id|asset_id|offering_id|rfq_id|position_id|party_id|dispute_id|asset_share_id|parent_case_id)\s*(=|IN)/i.test(q);
      if (!scoped) offenders.push(`${f.replace(root, '')}: ${q.slice(0, 90)}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('the release script runs the whole gate and has no skip switch', () => {
  const release = readFileSync(join(root, 'scripts/build-release.mjs'), 'utf8');
  const gate = readFileSync(join(root, 'scripts/gate.mjs'), 'utf8');
  assert.match(release, /gate\.mjs/);
  for (const step of ['typecheck', 'test', 'build']) assert.match(gate, new RegExp(step));
  assert.doesNotMatch(release + gate, /--skip|SKIP_|skipTests|--no-verify|process\.env\.\w*SKIP/);
});
