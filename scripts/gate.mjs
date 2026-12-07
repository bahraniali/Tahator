/**
 * The local gate: typecheck (incremental), all tests in parallel on real databases, the client build with its bundle budget,
 * the code map check, and the browser test when asked (--e2e). Stops at the first failure.
 *
 * Rules: the release script runs exactly this; there is no switch to skip a step.
 * Never: depends on a hosted CI.
 */
import { spawnSync } from 'node:child_process';
const steps = [
  ['typecheck', ['npx', 'tsc', '-p', 'tsconfig.server.json']],
  ['typecheck client', ['npx', 'tsc', '-p', 'tsconfig.client.json']],
  ['test', ['node', '--import', 'tsx', '--test', '--test-concurrency=4', 'server/test/**/*.test.ts']],
  ['build', ['node', 'scripts/build-client.mjs']],
  ['map', ['node', 'scripts/map.mjs', '--check']],
];
if (process.argv.includes('--e2e')) steps.push(['e2e', ['node', 'scripts/e2e.mjs']]);
for (const [name, [cmd, ...args]] of steps) {
  const t = Date.now();
  const r = spawnSync(cmd, args, { stdio: name === 'test' ? ['ignore', 'pipe', 'inherit'] : 'inherit', env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  if (name === 'test') {
    const out = r.stdout.toString();
    const summary = out.split('\n').filter((l) => /^# (tests|pass|fail)/.test(l)).join(' ');
    console.log(summary);
    if (r.status !== 0) console.log(out.split('\n').filter((l) => /^not ok|error:|expected|actual/.test(l)).join('\n'));
  }
  if (r.status !== 0) { console.error(`gate failed at: ${name}`); process.exit(1); }
  console.log(`✓ ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
}
console.log('gate passed');
