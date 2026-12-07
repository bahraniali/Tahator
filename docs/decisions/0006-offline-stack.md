# 0006 Offline build stack and the path to the standard stack
- Date: 2026-12-07
- Status: superseded by 0013 (2026-12-07)
## Why
The build environment had no network: npm installs were refused. Only packages already on the machine could be used.
## Decision
Stand-ins for the playbook's standard stack, each behind one seam:
| standard | used here | seam to swap |
|---|---|---|
| Express 5 | node:http with a small named-route router | server/src/http/router.ts, app.ts |
| Kysely + MariaDB | node:sqlite (SQLite 3.x) behind one Db class | server/src/db/db.ts, migrations |
| Inertia | JSON API + React SPA with shared named routes | shared/routes.ts |
| Vite | esbuild + Tailwind 4 compile() | scripts/build-client.mjs |
| Vitest | node:test via tsx | server/test |
| @types/react | a hand-written type shim | client/src/types/react-shim.d.ts |
## Measured
Typecheck clean; 45 test files pass in parallel on per-test SQLite copies; first load 91 KB gzip of the 220 KB budget.
## Consequences
When the network is allowed: install @types/react and delete the shim; move to MariaDB by porting SQL dialect (booleans, upserts, BEGIN IMMEDIATE → SELECT … FOR UPDATE on the asset row) in db.ts and the migrations; the domain code does not change. SQLite is fine for a single server with one writer; MariaDB is needed before several app servers.
