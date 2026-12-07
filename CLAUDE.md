# Tahator — construction barter and purchasing platform

Persian (RTL) web app for a brokerage that runs construction barters (goods + services against units, land, ready property; mixed with cash; one unit shared by several suppliers), cash purchasing with RFQs, contract monitoring until both sides deliver, a party portal, disputes, liquidity for suppliers, and the company acting as a financial intermediary with investors.

## How to work here
- Inspect only task-relevant files; skip node_modules, dist, release-out/, test-results/.
- Where is X? grep docs/map.md and docs/map/*.md first (built by `npm run map`; never edit by hand).
- Who calls / how does A reach B? graphify explain/path/query (see docs/DEVELOPING.md), then read only the lines it points to.
- Why? grep docs/decisions for the topic; read one record, not the folder.
- Resume from docs/progress.md (short); never read progress-archive.md unless asked.
- Re-run only failing tests while fixing (`npm run test:changed` or `npx vitest run <file>`); full gate at milestones (`npm run gate`).

## Gate (all must pass, nothing skipped)
`npm run typecheck` · `npm run db:types -- --check` · `npm test` · `npm run build` (220 KB gzip first-load budget) · `npm run map -- --check` · `npm run e2e` when a page changed. `npm run gate -- --e2e` runs all. Needs local MariaDB (docs/DEVELOPING.md).

## Stack (decision 0013)
Express 5 + Kysely on MariaDB (types in server/src/db/schema.ts from `npm run db:types`) + Inertia 3 + React 19 + Vite + Tailwind 4 + Vitest (one database per worker). One company: no org_id (0011).
Pages talk Inertia; route names in shared/routes.ts (pages `page.*`, actions under /api), handlers in server/src/http/controllers, mounted by server/src/http/routes.ts; used as route('name', { id }).

## Rules
- Every module starts with a header block: one-sentence summary, `Rules:`, `Never:`. The map fails without it.
- One rule in one place: domain functions take `(deps, actor, …)`; controllers only read input and call one domain function; pages never decide permissions.
- One company (0011): no org_id. Party actors (portal) see only rows of their own party, filtered in SQL; another party's row → 404.
- Domain queries go through typed Kysely (`deps.db.q`), never raw SQL strings; a schema change ships with its regenerated schema.ts.
- Money is integer rials in `*_rials` columns, cap 10^15, shown as toman; shares in basis points (`*_bp`).
- Ledger is append-only and every journal sums to zero; corrections are new journals with a `ref`.
- Writes that must not race run in `db.tx` (global write lock + transaction); a unit share is committed only inside it.
- POSTs carry an Idempotency-Key (one per opened form); offline evidence carries a client key.
- Sensitive fields (national id, bank account) are sealed (AES-256-GCM) with a blind index; reveal is permission-checked and audited.
- Files are encrypted at rest and served only through the access-checked route; never static.
- Migrations are forward-only and checksummed; never edit an applied one.
- Four eyes: a review task, a contract signature and an obligation acceptance are done by someone other than the doer.
- UI: Persian, RTL, phone first (44 px targets, bottom bar), labels from shared/glossary.ts, no fake data, undo instead of «are you sure», every state (loading, empty, error) designed.
- Never: an endpoint that runs uploaded code or shell; secrets in logs, audit, job payloads or chat; filtering private data only in the UI; asking for a private key.

## Owner
The owner has only a phone. Ask with one tap or one paste. «درست شد» only after the owner confirms on their device; anything tested only with fakes is reported as such.
