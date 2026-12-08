/**
 * Repository rules that keep the code honest: the map matches the code, no banned word reaches the screen,
 * every money column is named in rials, every query of a tenant table filters by organisation, and no release step can be skipped.
 */
import { test } from 'vitest';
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

test('money columns carry their unit (_rials) and every amount column is a BIGINT', () => {
  const sql = walk(join(root, 'server/migrations')).map((f) => readFileSync(f, 'utf8')).join('\n');
  const suspicious = [...sql.matchAll(/^\s+(\w*(amount|price|value|fee|limit|exposure|offer|expected)\w*)\s+(\w+)/gim)]
    .filter((m) => !m[1]!.endsWith('_id') && !m[1]!.endsWith('_rials') && !m[1]!.endsWith('_bp') && !m[1]!.endsWith('_x100') && !m[1]!.endsWith('_minor') /* a foreign amount in its smallest unit (0026) */ && !['value'].includes(m[1]!))
    .map((m) => m[1]);
  assert.deepEqual(suspicious, []);
  assert.ok(![...sql.matchAll(/_rials\s+(\w+)/g)].some((m) => m[1] !== 'BIGINT'), 'every _rials column is BIGINT');
  assert.ok(![...sql.matchAll(/_minor\s+(\w+)/g)].some((m) => m[1] !== 'BIGINT'), 'every _minor column is BIGINT');
});

test('one company: no org_id or orgs table is left anywhere (decision 0013)', () => {
  const files = [...walk(join(root, 'server/migrations')), ...walk(join(root, 'server/src'))].filter((x) => /\.(sql|ts)$/.test(x));
  const offenders = files.filter((f) => /\borg_id\b|\borgs\b|\borgId\b/.test(readFileSync(f, 'utf8'))).map((f) => f.replace(root, ''));
  assert.deepEqual(offenders, []);
});

test('domain queries are typed: no raw SQL strings through db.get/all/run in server/src/domain', () => {
  const offenders = walk(join(root, 'server/src/domain')).filter((x) => x.endsWith('.ts'))
    .filter((f) => /\bdb\.(get|all|run|sumBig)\s*[<(]/.test(readFileSync(f, 'utf8'))).map((f) => f.replace(root, ''));
  assert.deepEqual(offenders, []);
});

test('the release script runs the whole gate and has no skip switch', () => {
  const release = readFileSync(join(root, 'scripts/build-release.mjs'), 'utf8');
  const gate = readFileSync(join(root, 'scripts/gate.mjs'), 'utf8');
  assert.match(release, /gate\.mjs/);
  for (const step of ['typecheck', 'test', 'build']) assert.match(gate, new RegExp(step));
  assert.doesNotMatch(release + gate, /--skip|SKIP_|skipTests|--no-verify|process\.env\.\w*SKIP/);
});

test('icons come through one door (client/src/lib/icons.tsx) and each icon has one meaning', () => {
  const others = walk(join(root, 'client/src')).filter((f) => /\.tsx?$/.test(f) && !f.endsWith(join('lib', 'icons.tsx')));
  for (const f of others) assert.doesNotMatch(readFileSync(f, 'utf8'), /@tabler\//, `${f} imports @tabler directly`);
  const door = readFileSync(join(root, 'client/src/lib/icons.tsx'), 'utf8');
  const used = [...door.matchAll(/^\s+\w+: (Icon\w+),$/gm)].map((m) => m[1]);
  assert.ok(used.length > 10);
  assert.equal(new Set(used).size, used.length, 'an icon is used for two meanings');
  assert.doesNotMatch(door, /from '@tabler\/icons-react'/, 'deep imports only (the barrel pulls 5,000 icons into dev)');
});
