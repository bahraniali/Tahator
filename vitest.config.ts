/**
 * Vitest: server tests in parallel forks, each worker on its own MariaDB database (server/test/test-db.ts).
 *
 * Rules: pool forks with isolation; no test depends on another file's leftovers.
 * Never: runs files one after another to hide shared state.
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['server/test/**/*.test.ts'],
    pool: 'forks',
    isolate: true,
    maxWorkers: 4,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
