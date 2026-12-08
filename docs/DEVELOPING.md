# Developing

Requirements: Node ≥ 22.13 and MariaDB 10.11 (or newer) on the same machine. Packages are in package.json (Express 5, Kysely, mysql2, React 19, Inertia 3, Vite, Tailwind 4, Vitest, Playwright).

One-time database setup (a development password, never a real one):
```
sudo mariadb -e "CREATE USER 'tahator'@'localhost' IDENTIFIED BY 'tahator-dev';
                 CREATE USER 'tahator'@'127.0.0.1' IDENTIFIED BY 'tahator-dev';
                 GRANT ALL ON \`tahator%\`.* TO 'tahator'@'localhost';
                 GRANT ALL ON \`tahator%\`.* TO 'tahator'@'127.0.0.1';"
```
Tests use databases named `tahator_test_*` (TEST_DB_DATABASE changes the prefix), the browser test `tahator_e2e` (must end in `_e2e`), the types script `tahator_types`; each is created and emptied by its tool.

```
npm run typecheck          # server, scripts and client, incremental (.cache/)
npm run db:types           # regenerate server/src/db/schema.ts from the migrations (`-- --check` in the gate)
npm test                   # Vitest; each worker has its own database copied from a migrated template
npm run test:changed       # only tests related to changed files
npm run build              # Vite → dist/client, hashed, br/gz, fails above 220 KB gzip first load
npm run e2e                # seeds tahator_e2e, starts the real server, Playwright at 390×844 and desktop (build first)
npm run map                # rebuild docs/map*; `-- --check` in the gate
npm run gate               # all of the above except e2e (add -- --e2e)
```

Run locally:
```
export DB_PASSWORD=tahator-dev DB_DATABASE=tahator_dev
TAHATOR_ADMIN_PASSWORD='<typed by you>' DATA_DIR=./data npm run cli -- bootstrap "نام مجموعه" admin
npm run build && DATA_DIR=./data npm start        # http://127.0.0.1:8300
npm run dev:client                                # rebuilds the client on change (no hot reload: the CSP refuses inline scripts)
```
Environment: DATA_DIR, PORT (8300), DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_DATABASE, DB_SOCKET, STATIC_DIR, NO_WORKER=1, SERVER_TIMING=1, BALE_BOT_TOKEN, BALE_BOT_USERNAME (optional: link on «اتصال بله»), COOKIE_SECURE, NODE_ENV=production.

How a page works: `shared/routes.ts` names it (`page.case` → `/cases/:id`); `server/src/http/controllers/pages.ts` names its React component and loads its props (reusing the JSON handler of the same data); `client/src/main.tsx` maps the component name to the page file; the page reads `usePageData()` and calls `reload()` after an action. Actions are JSON POSTs to `/api/...` with an Idempotency-Key (client/src/lib/api.ts).

Code graph (optional, outside the repo): `uv tool install graphifyy==0.9.108`, then `GRAPHIFY_BACKEND=none graphify update .`; never enable a model backend.

Layout:
- server/src/domain — rules, one module per area (board, qualification, deals, contracts, ledger, procurement, execution, disputes, portal, liquidity)
- server/src/http — app (Express), routes (mounting), router (registry), inertia (page protocol), controllers (one per phase group + pages)
- server/src/db — Db (Kysely pool, transactions, write lock), migrate, schema.ts (generated)
- server/src/worker — job queue, leader lock, schedulers, Bale sender
- server/migrations — forward-only SQL for MariaDB
- client/ — index.html, src (Pages, Components, lib: api, page, router, offline queue), fonts, public
- shared — routes, money, time, glossary
