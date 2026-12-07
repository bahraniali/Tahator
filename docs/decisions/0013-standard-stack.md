# 0013 Standard stack on MariaDB, one company
- Date: 2026-12-07 (owner: «اول استاندارد، بعد سرور»; «سامانه یک‌شرکتی است: org_id و جدول orgs در همین بازنویسی حذف شوند»)
- Status: accepted; supersedes 0006 (offline stand-ins) and completes 0011
## Why
The offline stand-ins of 0006 had to go before the first server, while no real data exists. The owner also decided the system serves one company (0011), so the tenant column was removed in the same pass instead of being ported.
## Decision
| part | now | where |
|---|---|---|
| HTTP | Express 5; JSON actions under /api with guard, CSRF, idempotency key, error answer | server/src/http/app.ts, routes.ts, router.ts |
| Pages | Inertia 3: every page is a named route (`page.*`) whose props the server loads by reusing the JSON handler of the same data | shared/routes.ts, server/src/http/controllers/pages.ts, inertia.ts |
| Data | Kysely on MariaDB 10.11 (mysql2), types generated from the migrations | server/src/db/db.ts, schema.ts, `npm run db:types` |
| Migrations | rewritten once for MariaDB (nothing was installed); forward-only and checksummed from here on | server/migrations |
| Build | Vite 8 + @vitejs/plugin-react + @tailwindcss/vite; pre-compression and the 220 KB budget in scripts/build-client.mjs | vite.config.ts |
| Tests | Vitest, one real database per worker copied from a migrated template | vitest.config.ts, server/test/test-db.ts |
| Types | real @types/react; the shim is gone | tsconfig.client.json |
Details that the code alone does not explain:
- One company: no org_id and no orgs table. The company is the platform party (`parties.is_platform = 1`), created once by `cli bootstrap`. The boundary that matters is between parties: a portal user sees only rows of its own party, filtered in SQL, and another party's row answers 404. Tests: server/test/party-scope.test.ts, phase5-portal, http-guards.
- Write lock: the outer `db.tx` takes `GET_LOCK('tahator_write')` on its own connection and then BEGIN; nested calls use savepoints. This keeps the guarantee BEGIN IMMEDIATE gave on SQLite (a unit share is committed by one writer at a time); commitShare also locks the asset row with FOR UPDATE.
- The worker's leader lock is a lease row (leader_locks), not GET_LOCK, because pooled connections rotate.
- Actions stay JSON (not Inertia form posts): every POST needs its Idempotency-Key, and evidence sent offline is replayed from the phone's queue; after an action the page calls `router.reload()` to get fresh props. Option lists inside dialogs (parties, assets, matches, files) are also read from the JSON routes when the dialog opens.
- An Inertia visit to a missing or foreign page gets the «not found» page with status 200 (an error status would open Inertia's dialog); a full page load gets 404.
- The Inertia progress bar is off: it injects an inline style, and the CSP allows only same-origin styles and scripts. The page object goes in `<script type="application/json">`, which the CSP does not block.
## Measured
Gate green: typecheck (server, scripts, client), schema types current, 50 tests on MariaDB in 12 files, first load 127.6 KB gzip of 220 KB (React + Inertia + the daily pages), map current, browser test green at 390×844 and desktop (26 screenshots). Tested only in this build machine: local MariaDB, headless Chromium; no real server or phone yet.
## Consequences
- A developer needs a local MariaDB with a user that may create `tahator%` databases (DEVELOPING.md).
- Backups become `mariadb-dump --single-transaction` plus `files/` and `app.key` (decision 0012 builds this).
- Adding a column: write a migration, run `npm run db:types`, commit both; the gate fails if schema.ts is stale.
## Decided by the build thread; to review
- Actions as JSON with reload instead of Inertia form posts (reason above).
- `npm run dev:client` rebuilds the client on change (no hot reload), because a Vite dev server needs inline scripts the CSP refuses.
