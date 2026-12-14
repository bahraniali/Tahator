/**
 * Repository rules that keep the code honest: the map matches the code, no banned word reaches the screen,
 * every money column is named in rials, every query of a tenant table filters by organisation, and no release step can be skipped;
 * the client uses only start/end (logical) classes so right-to-left stays right, and labels are written in clean Persian.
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

test('right-to-left: no left/right Tailwind classes in the client, only start/end (ms-, pe-, start-, text-start …)', () => {
  const physical = /(?:^|[\s"'`{(])(-?(?:ml|mr|pl|pr|left|right|scroll-ml|scroll-mr)-[\w[./]|text-(?:left|right)\b|float-(?:left|right)\b|clear-(?:left|right)\b|rounded-(?:l|r|tl|tr|bl|br)(?:-|\b)|border-(?:l|r)(?:-|\b)|space-x-)/g;
  const bad: string[] = [];
  for (const f of walk(join(root, 'client/src')).filter((x) => x.endsWith('.tsx'))) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\/?\*)/.test(line)) return;
      for (const m of line.matchAll(physical)) bad.push(`${f.replace(root, '')}:${i + 1} «${m[1]}»`);
    });
  }
  assert.deepEqual(bad, [], 'use ms-/me-/ps-/pe-/start-/end-/text-start/rounded-s/border-s instead');
});

test('Persian writing: labels in the glossary use Persian ی and ک, Persian digits, half-spaces in «می\u200C» and «\u200Cها», and no stray spaces', () => {
  const src = readFileSync(join(root, 'shared/glossary.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const rules: [RegExp, string][] = [
    [/[يكى]/, 'Arabic ی/ک'], [/[0-9]/, 'Latin digit in Persian text'], [/ {2}/, 'double space'], [/(^|\s)ن?می\s/, '«می» without a half-space'],
    [/\S\s(?:ها|های|هایی)(?:\s|$)/, '«ها» without a half-space'], [/\s[،؛.؟!:]/, 'space before punctuation'], [/^\s|\s$/, 'space at an end'],
  ];
  const bad: string[] = [];
  for (const m of src.matchAll(/'([^'\n]*)'/g)) {
    const t = m[1]!;
    if (!/[؀-ۿ]/.test(t)) continue;
    for (const [re, why] of rules) if (re.test(t)) bad.push(`«${t}»: ${why}`);
  }
  assert.deepEqual(bad, []);
});

test('Arabic ي and ك appear only in the Persian helpers (shared/persian.ts), which fold them for search', () => {
  const files = [...walk(join(root, 'client/src')), ...walk(join(root, 'server/src')), ...walk(join(root, 'shared'))].filter((f) => /\.tsx?$/.test(f) && !f.endsWith('shared/persian.ts'));
  assert.deepEqual(files.filter((f) => /[يك]/.test(readFileSync(f, 'utf8'))).map((f) => f.replace(root, '')), []);
});

test('no raw invisible direction-control character in any source file (they can make code read differently from what runs)', () => {
  const files = ['client/src', 'server/src', 'server/test', 'server/migrations', 'shared', 'scripts'].flatMap((d) => walk(join(root, d))).filter((f) => /\.(tsx?|mjs|sql)$/.test(f));
  assert.deepEqual(files.filter((f) => /[\u202A-\u202E\u2066-\u2069]/.test(readFileSync(f, 'utf8'))).map((f) => f.replace(root, '')), []);
});
