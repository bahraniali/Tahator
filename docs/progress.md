# Progress

## How to resume
Read CLAUDE.md, then this file. `npm run gate -- --e2e` must pass before any change is called done. Open questions are at the bottom.

## State on 2026-12-07
Phases 0–6 built in one pass, offline (decision 0006). Gate green: server and client typecheck, 45 server tests (domain per phase, HTTP guards for every route, repository rules, release signing), client build 91 KB gzip first load, map current, browser test at 390×844 and desktop (26 screenshots in test-results/screens).

| phase | what exists |
|---|---|
| 0 base | CLAUDE.md, decisions 0001–0010, map + check, wording/tenant/money/guard tests, gate, test:changed, release build + Ed25519 sign/verify, deploy notes, CLI bootstrap |
| 1 cases and board | parties (sealed ids, blind index), projects, assets of every kind, catalog with goods+service packages, requests, board templates (barter 9 stages, purchase 6), tasks with review/blocked/skip/undo, today list, encrypted files |
| 2 deals | qualification (5 axes, tiers, limits, skip rule), deal legs, package → goods + service legs, auto cash difference, valuation methods, committee with limit override, guarantees, asset locking that never double-commits, contracts (four eyes, frozen text, amendments), double-entry ledger, RFQ → quotes → award → purchase deal |
| 3 execution | obligations from legs, evidence with photo/time/place and client-key de-dup, four-eyes review, health colours, staged release of shares, 10 % service retention, handover and settlement gates, 14/3/late alerts via Bale queue, inspector phone page with offline queue |
| 4 disputes | five-step ladder with due days, pause and freeze, suspense postings, repeat-breach jump, settlement/compensation/replacement/termination with ledger effects, score penalties, printable evidence bundle, owner summary |
| 5 portal | party home, my cases, to-do with proof sending, signed contract text, requests, quotes, liquidity ask, free JSON export; every other party's record is 404 |
| 6 money | liquidity queue with discount suggestion, buyback, transfer with builder consent, platform buys a share, platform guarantee, full intermediary deal, investors' capital accounts, exposure limits, position allocation and profit/loss sharing, fractional mother/child cases, matching |

## Real vs fake
- Tested only with fakes: Bale messages (fake notifier), the server (local process), the browser (headless Chromium). No real server, no real Bale bot, no real phone yet.
- Not built: Android/iOS shell (Capacitor), Bale chat-id linking page, a staff notifications page, notary/registry integrations, bank payment links, reports export to Excel.

## Next (decided 2026-12-07: 0011, 0012)
Order for the next session (needs package installs, so network must be allowed):
1. Clone github.com/bahraniali/tahator; read CLAUDE.md and this file.
2. Stack migration (0011): Express 5 + Kysely/MariaDB (schema types) + Inertia + Vite + Vitest per-worker databases + @types/react; drop org_id (single company) in the same pass, since every query is rewritten for Kysely anyway; keep every domain test green.
3. (done 2026-12-07) Persian date picker (DateField, shared/time.ts toJalali/fromJalali, tested for every day 2024–2034); Vazirmatn self-hosted (THIRD_PARTY.md).
4. Delivery chain (0012): publish-release script → releases branch + tag; settings «به‌روزرسانی» page; root updater with blue/green, backup, rollback, Bale report; installer + hardened systemd + Nginx; nightly backup with restore drill; heartbeat.
5. Server setup page for the owner's phone (user-data script) — server is in Iran, GitHub reachable, no domain yet.

## Open (owner)
1. Lawyer: replace the sample contract texts (0008) and review the investor contracts and licensing (0005).
2. Business numbers: tier limits, penalties (0007), profit share, discount curve, retention, dispute step days (0009).
3. Screen words after interviews (0004).
4. Hosting and backup provider; domain; Bale bot token.
5. Network for the standard stack (0006).

## Log
- 2026-12-07 phases 0–6 built; gate and e2e green; repository packaged for the owner.
- 2026-12-07 owner: single company, separate repo, standard stack before server, updates from settings (0011, 0012).
