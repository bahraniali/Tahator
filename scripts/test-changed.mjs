/**
 * Runs only the test files related to what changed since the last commit (a test whose name or imports match a changed module),
 * for quick feedback while fixing; the full suite still runs at milestones and in the gate.
 *
 * Rules: when a migration, a helper or the router changed, it runs everything.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
const changed = execFileSync('git', ['diff', '--name-only', 'HEAD'], { encoding: 'utf8' }).split('\n').concat(execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n')).filter(Boolean);
const all = readdirSync('server/test').filter((f) => f.endsWith('.test.ts')).map((f) => `server/test/${f}`);
const broad = changed.some((f) => /migrations\/|test\/(helpers|scenario|http-helpers)|http\/(app|router)|db\//.test(f));
const stems = changed.filter((f) => /\.(ts|tsx)$/.test(f)).map((f) => f.split('/').pop().replace(/\.(test\.)?tsx?$/, ''));
const pick = broad ? all : all.filter((t) => changed.includes(t) || stems.some((s) => readFileSync(t, 'utf8').includes(`/${s}.ts`)));
if (!pick.length) { console.log('no related tests'); process.exit(0); }
console.log(`running ${pick.length} of ${all.length} test files`);
process.exit(spawnSync('node', ['--import', 'tsx', '--test', '--test-concurrency=4', ...pick], { stdio: 'inherit' }).status ?? 1);
