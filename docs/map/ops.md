# Migrations, scripts, decisions

## Migrations

- `server/migrations/0001_base.sql` — Base: users, sessions, audit, idempotency, jobs, leader locks, documents, notifications. One company (decision 0011): no tenant table or tenant column.
- `server/migrations/0002_cases_and_board.sql` — Phase 1: parties, projects and assets, catalog, requests, versioned board and tasks.
- `server/migrations/0003_deals_ledger_contracts.sql` — Phase 2: qualification scores, deals and legs, valuations, committee, contracts, ledger, guarantees, purchasing.
- `server/migrations/0004_execution.sql` — Phase 3: obligations built from legs, evidence, reviews, alert de-duplication.
- `server/migrations/0005_disputes.sql` — Phase 4: disputes with an escalation ladder.
- `server/migrations/0006_liquidity_intermediary.sql` — Phase 6: liquidity requests, intermediary positions with investor allocations, exposure limits.
- `server/migrations/0007_app_settings.sql` — Company-wide settings that the system manager changes from the settings pages (first: the main colour).
- `server/migrations/0008_categories.sql` — Fixed two-level category tree for goods and services (product meeting 1, owner request 2026-12-07).
- `server/migrations/0009_contract_library.sql` — 0.3 phase 2 (owner 2026-12-08): Settings → «قراردادها» and «فهرست قیمت».
- `server/migrations/0010_proformas.sql` — 0.3 phase 2 (owner 2026-12-08, meeting 2 §8–9): the quote («پیش‌فاکتور») built like ordering from a menu.
- `server/migrations/0011_roles.sql` — 0.3 phase 3 (owner 2026-12-08): new roles with chosen permissions, and changed permissions for the ready roles.
- `server/migrations/0012_document_kinds.sql` — 0.3 phase 4 (meeting 2: photos, plans and contract attachments): every file carries a kind label; a project plan may name a floor,
- `server/migrations/0013_currencies_options.sql` — 0.3 phase 4 (meeting 2, «واحدهای پول»; decision 0026): an amount may be in a foreign currency; it keeps the amount in the currency's
- `server/migrations/0014_todos.sql` — 0.3 phase 5 (decision 0027): free tasks beside the stage tasks of a case — assignee, deadline, priority, checklist,
- `server/migrations/0015_contract_builder.sql` — 0.3 phase 6 (decision 0028): the contract builder's choices kept with each version, legal review for a special clause,
- `server/migrations/0016_monitoring.sql` — 0.3 phase 6 (decision 0028): two-sided monitoring — the receiver confirms «دریافت شد», either side reports progress,
- `server/migrations/0017_bale_link.sql` — 0.3 phase 7 (decision 0029): a person links Bale by sending a short code to the company's bot; codes are stored hashed and expire,
- `server/migrations/0018_request_model.sql` — 0.4 phase 1 (decision 0030): the case starts as a «درخواست» of one builder for one project, with need cards
- `server/migrations/0019_people.sql` — 0.4 phase 2 (decision 0031): what the company needs to know about builders, projects, suppliers and referrers.
- `server/migrations/0020_need_rfq.sql` — 0.4 phase 3 (decision 0032): a request for quotes per need card, in barter and in cash; a technical offer beside the price; the price reviewed by finance.
- `server/migrations/0021_mandate_valuation.sql` — 0.4 phase 4 (decision 0033): the builder's brokerage contract with the company, a property valuation that expires, the referrer's commission.
- `server/migrations/0022_deal_cases.sql` — 0.4 phase 5 (decision 0034): one request, several deals: each winning supplier's cards go into a deal case of their own;
- `server/migrations/0023_mandate_signature.sql` — 0.5 (process review, owner's note on «امضای سازنده ثبت شد»): recording the builder's signature on the brokerage contract
- `server/migrations/0024_contract_groups.sql` — 0.5 (process review, owner's choice «دو قرارداد جدا ولی به‌هم‌بسته»): need cards won by different suppliers can go into
- `server/migrations/0025_core_reset.sql` — 0.6 (decision 0037, the CEO meeting «بازنگری کل ورک‌فلو»): the work no longer moves through a case with a stage board.
- `server/migrations/0026_catalog_needs_scope.sql` — Owner feedback on 0.6.1 (decision 0039): a need is picked from the goods-and-services table with an amount in that item's unit;
- `server/migrations/0027_terms_by_pricing_expert.sql` — The amount and terms of an agreement are approved by the pricing expert («کارشناس قیمت‌گذاری»), the case expert or an admin (decision 0041):
- `server/migrations/0028_unit_extras_amenities.sql` — A unit's parking spaces and storerooms with the price of one of each; the unit's base value includes them.
- `server/migrations/0029_requests_hold_needs.sql` — One entry for everything incoming (owner 2026-12-14): a request is the envelope (who, which project, how paid, how urgent, from where)
- `server/migrations/0030_asset_types.sql` — Asset types (owner 2026-12-14, decision 0044): not every asset is a unit of a project, and not every asset has an area. Each type has a
- `server/migrations/0031_asset_prices_quantity_shares.sql` — Daily prices and shares by quantity (owner 2026-12-15, decision 0047): a coin, gold gram or other unit-priced asset type gets a price of the day

## Scripts

- `scripts/build-client.mjs` — Builds the browser app with Vite into dist/client, pre-compresses every file (br, gz), prints a report of every chunk,
- `scripts/build-release.mjs` — Builds a release folder from a clean checkout of main: runs the full gate, packs what the server needs (server source, migrations,
- `scripts/build-setup-page.mjs` — Builds the phone server-setup page (deploy/setup/server-setup.html) from its template, the user-data maker, the first-boot script
- `scripts/db-types.ts` — Regenerates server/src/db/schema.ts (the Kysely types) from the migrations: migrates a scratch database, runs kysely-codegen on it,
- `scripts/e2e-seed.ts` — Seeds an end-to-end test installation (a temporary folder only): staff with each role, two builders and a supplier with portal access,
- `scripts/e2e.mjs` — Browser test on a phone-sized screen (390×844) and a desktop: seeds a temporary installation, starts the real server,
- `scripts/gate.mjs` — The local gate: typecheck (incremental), the Kysely types against the migrations, all tests (Vitest, one MariaDB database per worker),
- `scripts/map.mjs` — Builds the code map in docs/map.md and docs/map/*.md from the code itself (parsed with the TypeScript compiler, never run):
- `scripts/publish-release.mjs` — Publishes a signed release: adds release-out/<version>/ as the folder <version>/ on the append-only «releases» branch, tags the
- `scripts/sign-release.mjs` — Signs a release, or attaches a signature made elsewhere. Three ways, all ending in release-out/<version>/SHA256SUMS.sig:
- `scripts/test-changed.mjs` — Runs only the test files related to what changed since the last commit (a test whose name or imports match a changed module),
- `scripts/verify-release.mjs` — Verifies a release folder from the command line (the same check the server's updater runs): signature over SHA256SUMS against

## Decisions

- `docs/decisions/0001-scope-and-phases.md` — 0001 Scope and phases: barter and cash purchasing on one board
- `docs/decisions/0002-tenancy.md` — 0002 Every tenant row carries org_id from day one
- `docs/decisions/0003-disputes-before-portal-and-bale.md` — 0003 Disputes before the portal; alerts through Bale
- `docs/decisions/0004-glossary-provisional.md` — 0004 Screen words are provisional until owner interviews
- `docs/decisions/0005-financial-intermediary.md` — 0005 The company as financial intermediary: three shapes, inside the brokerage, with limits
- `docs/decisions/0006-offline-stack.md` — 0006 Offline build stack and the path to the standard stack
- `docs/decisions/0007-qualification-defaults.md` — 0007 Qualification axes, tiers and default limits
- `docs/decisions/0008-contract-templates-need-lawyer.md` — 0008 Contract templates are samples until the lawyer approves them
- `docs/decisions/0009-business-numbers.md` — 0009 Business numbers left as placeholders
- `docs/decisions/0010-ledger-and-staged-release.md` — 0010 Ledger accounts and staged release of shares
- `docs/decisions/0011-single-company-separate-repo.md` — 0011 One company, one separate repository; standard stack before the server
- `docs/decisions/0012-updates-from-settings.md` — 0012 Software updates from the app's own settings page
- `docs/decisions/0013-standard-stack.md` — 0013 Standard stack on MariaDB, one company
- `docs/decisions/0014-release-signing-and-server-ops.md` — 0014 Release signing on the owner's phone, release format, updater spool, server operations
- `docs/decisions/0015-icons-and-role-navigation.md` — 0015 Tabler icons through one door; a menu for each role; the manager's first page is «داشبورد»
- `docs/decisions/0016-appearance-settings.md` — 0016 Appearance: night mode per person, main colour per company
- `docs/decisions/0017-identity-and-roles.md` — 0017 Company identity (name, logo, font) and roles review
- `docs/decisions/0018-bold-dark-look-and-motion.md` — 0018 The «تیره و پرانرژی» look and motion
- `docs/decisions/0019-corner-ladder.md` — 0019 One corner ladder
- `docs/decisions/0020-cards-not-dropdowns.md` — 0020 Cards and sheets instead of drop-downs
- `docs/decisions/0021-fixed-categories.md` — 0021 A fixed category tree for goods and services
- `docs/decisions/0022-ci-signing.md` — 0022 Releases are signed in GitHub with a second key
- `docs/decisions/0023-contract-library-and-proforma.md` — 0023 Contract library, price list and the menu quote
- `docs/decisions/0024-custom-roles.md` — 0024 New roles and changed permissions
- `docs/decisions/0025-files-plans-and-project-wizard.md` — 0025 Photos, plans (CAD) and the project wizard
- `docs/decisions/0026-currencies-and-item-options.md` — 0026 Currencies with a rate of the day, and menu item options
- `docs/decisions/0027-free-tasks.md` — 0027 Free tasks, reminders and views
- `docs/decisions/0028-contract-builder-and-monitoring.md` — 0028 Contract builder, verification and two-sided monitoring
- `docs/decisions/0029-bale-link-notices-excel.md` — 0029 Linking Bale, the notifications page and Excel exports
- `docs/decisions/0030-request-phases-needs-experts.md` — 0030 A case starts as a request: four phases, need cards, chosen experts
- `docs/decisions/0031-people-profiles-referrer-role-scores.md` — 0031 What we know about the people we deal with: profiles, referrers, a score per role, project facts
- `docs/decisions/0032-rfq-per-need-card.md` — 0032 A request for quotes per need card, in barter and in cash
- `docs/decisions/0033-brokerage-contract-valuation-commission.md` — 0033 The builder's brokerage contract, a property valuation that expires, the referrer's commission
- `docs/decisions/0034-one-request-several-deals-committee-limit.md` — 0034 One request, several deals; a committee limit; the draft contract on the portal
- `docs/decisions/0035-old-path-removed-staff-guide.md` — 0035 The old path is removed; portal requests feed the new request; staff guide
- `docs/decisions/0036-one-timeline-need-flowcharts-wizard-linked-contracts.md` — 0036 One timeline per case, a flowchart per need, the case wizard, linked contracts
- `docs/decisions/0037-core-reset-needs-offers-agreements.md` — 0037 Core reset: needs, offers and agreements instead of the case board
- `docs/decisions/0038-agreement-work-list.md` — 0038 One work list per agreement stage
- `docs/decisions/0039-catalog-needs-supplier-scope-party-steps.md` — 0039 Needs from the catalog, supplier scope, the expert records party steps, hard delete, real error causes
- `docs/decisions/0040-offer-rows-and-sheet.md` — 0040 Offers as one short row per supplier, with a detail sheet
- `docs/decisions/0041-simple-deal-step-expert-drives-all.md` — 0041 A simple «معامله» step; no risk committee; the case expert moves every step
- `docs/decisions/0042-kashi-lessons-and-project-wizard.md` — 0042 Lessons from the Kashi design system; parking, storerooms, shared spaces and floors to scale in «پروژه تازه»
- `docs/decisions/0043-one-request-many-needs-and-request-wizard.md` — 0043 One «درخواست‌ها» for everything incoming; a need is one item of a request; the request wizard
- `docs/decisions/0044-asset-types.md` — 0044 Asset types: not every asset is a project unit, and not every asset has an area
- `docs/decisions/0045-dashboard-before-the-first-agreement.md` — 0045 The dashboard shows the work before an agreement
- `docs/decisions/0046-supplier-catalog-named-from-categories.md` — 0046 «کاتالوگ تأمین‌کنندگان»: items named from the category table, kept on the supplier's page
- `docs/decisions/0047-attachments-and-quantity-shares.md` — 0047 Attachments where a price comes from; coin, gold and currency shares by quantity at the price of the day
