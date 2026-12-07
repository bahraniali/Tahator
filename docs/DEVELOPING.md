# Developing

Requirements: Node ≥ 22.13 (node:sqlite). Packages: react, react-dom, tailwindcss 4, esbuild, typescript, tsx, playwright (see package.json).

```
npm run typecheck          # server and client, incremental (.cache/)
npm test                   # node:test, parallel; each test copies a migrated template database
npm run test:changed       # only tests related to changed files
npm run build              # dist/client, hashed, br/gz, fails above 220 KB gzip first load
npm run e2e                # seeds a temp install, starts the real server, Playwright at 390×844 and desktop
npm run map                # rebuild docs/map*; `-- --check` in the gate
npm run gate               # all of the above except e2e (add -- --e2e)
```

Run locally:
```
TAHATOR_ADMIN_PASSWORD='<typed by you>' DATA_DIR=./data npm run cli -- bootstrap "نام مجموعه" admin
npm run build && DATA_DIR=./data npm start        # http://127.0.0.1:8300
```
Environment: DATA_DIR, PORT (8300), DB_FILE, STATIC_DIR, NO_WORKER=1, SERVER_TIMING=1, BALE_BOT_TOKEN, COOKIE_SECURE, NODE_ENV=production.

Code graph (optional, outside the repo): `uv tool install graphifyy==0.9.108`, then `GRAPHIFY_BACKEND=none graphify update .`; never enable a model backend.

Layout:
- server/src/domain — rules, one module per area (board, qualification, deals, contracts, ledger, procurement, execution, disputes, portal, liquidity)
- server/src/http — router, app, controllers (one per phase group)
- server/src/worker — job queue, leader lock, schedulers, Bale sender
- server/migrations — forward-only SQL
- client/src — pages, components, lib (api, router, offline queue)
- shared — routes, money, time, glossary
