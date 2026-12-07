/**
 * The local gate: typecheck (incremental), the Kysely types against the migrations, all tests (Vitest, one MariaDB database per worker),
 * the client build with its bundle budget, the code map check, and the browser test when asked (--e2e). Stops at the first failure.
 *
 * Rules: the release script runs exactly this; there is no switch to skip a step.
 * Never: depends on a hosted CI.
 */
import { spawnSync } from 'node:child_process';
const steps = [
  ['typecheck', ['npx', 'tsc', '-p', 'tsconfig.server.json']],
  ['typecheck client', ['npx', 'tsc', '-p', 'tsconfig.client.json']],
  ['db types', ['node', '--import', 'tsx', 'scripts/db-types.ts', '--check']],
  ['test', ['npx', 'vitest', 'run', '--reporter=dot']],
  ['build', ['node', 'scripts/build-client.mjs']],
  ['map', ['node', 'scripts/map.mjs', '--check']],
];
if (process.argv.includes('--e2e')) steps.push(['e2e', ['node', 'scripts/e2e.mjs']]);
for (const [name, [cmd, ...args]] of steps) {
  const t = Date.now();
  const r = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  if (r.status !== 0) { console.error(`gate failed at: ${name}`); process.exit(1); }
  console.log(`✓ ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
}
console.log('gate passed');
