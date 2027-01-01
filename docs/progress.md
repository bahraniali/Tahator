# Progress

## How to resume
Read CLAUDE.md, then this file. `npm run gate -- --e2e` must pass before any change is called done. Open questions are at the bottom.

## State on 2026-12-31 (sizes, day mode and field edges, decision 0050)
The owner pasted a design prompt and chose two parts of it: the side menu foot no longer runs off the edge, «برگرداندن» in a toast is
44 px, list rows open with the keyboard, field edges pass 3:1; the browser test also walks 14 main pages at 320–1920 px by day and night.
Offered, not asked for yet: one strong button per page, fewer cards, two columns on desktop, a fixed type scale. Then the owner asked for the names
of deal rows in two lines; under 380 px the amount moves below the name. Tested only with fakes.

## State on 2026-12-15 (0.7.0: party dashboard, decision 0048)
Party home as cards with «قدم بعدی شما», offer and agreement cards; own requests editable while new, own files taken off or replaced with
undo; builders and suppliers add their own projects, assets and catalog, approved by another expert before any deal (migration 0032);
«حساب من» with password change, day/night button, no settings for parties; provinces and cities in population order (Fars, Shiraz first);
Neshan map through the server once its key is pasted in Settings → «نقشهٔ نشان». Neshan tested only with a fake; everything with fakes.

## State on 2026-12-15 (0.6.8: attachments and quantity shares, decision 0047)
Proforma on offers (staff and portal), the builder's reply file (staff only), item photos in the request wizard, appraisal report on a
valuation, supplier price sheet on a price, rate source on a currency rate and on a coin price. Daily price of coin and gold typed by finance
(migration 0031, stale marked); coin, gold and currency go into a deal by quantity. Open: manual vs external price source. Next (0.6.9):
car, goods and property in their own units with price-list pricing. Tested only with fakes.

## State on 2026-12-14 (0.6.7: supplier catalog, decision 0046)
«کالا و خدمات» renamed «کاتالوگ تأمین‌کنندگان», grouped by top category; new items named from the category table plus a spec; a
supplier's page lists its catalog with add, take off and put back. Tested only with fakes.

## State on 2026-12-14 (0.6.6: asset types 0044, dashboard before agreement 0045)
Asset types in Settings (migration 0030, 14 default types with attributes; cheque off); «دارایی تازه» starts from type cards and asks
only that type's attributes and quantity; menu reads «پروژه‌ها و دارایی‌ها». Dashboard: «پیش از توافق» funnel and needs stuck a week;
zero tiles hidden and a start guide before the first agreement. Next: quantity-based shares of an asset in a deal («۳ سکه از ۱۰»),
pricing commodity assets from the price list. Tested only with fakes.

## State on 2026-12-14 (one «درخواست‌ها», decision 0043)
Requests and needs merged: a request holds items, each item is a need; portal requests wait as «تازه» until accepted. New request wizard
(kind cards, basket of items, ready bundles, payment cards) for staff and portal. Migration 0029. Team proposals still to build: asset
types in Settings, the pre-agreement dashboard. Tested only with fakes.

## State on 2026-12-14 (owner's notes after 0.6.4)
Fixed: the dashboard showed the raw stage key «Terms» (labels now from AGREEMENT_STAGE_LABEL, checked against the lifecycle by a test);
the side menu jumped to the top on every tap (scroll kept across pages); price list and every settings item left the menu for one
«تنظیمات» page (/settings). Team proposals written for the owner (not built yet): a pre-agreement dashboard, one inbox for requests vs
needs, and asset types in Settings. The release workflow compares screenshot pixels only on the machine kind in e2e/screens/RENDERER.txt.
Tested only with fakes.

## State on 2026-12-14 (Kashi lessons and project wizard, decision 0042)
The owner asked to evaluate the Kashi design system; we kept our own and built what it does well (shared/persian.ts, Stepper, axe and
screenshot comparison in the browser test, RTL and Persian-writing repo rules). The wizard got parking spaces and storerooms with prices,
floors above and below, unit cells as wide as their area, and «مشاعات». Migration 0028. Gate green with e2e; tested only with fakes.

## State on 2026-12-11 (simple deal step, decision 0041)
The owner asked for a simple path after the price: «معامله» (amount, how the builder pays with property by area × price per metre or
cash, balance with one-tap fixes), then the pricing expert approves and «قرارداد و تضامین» opens. No risk committee or score gate; the
case expert can do every step (four eyes dropped where it blocked one person). Migration 0027. Tested only with fakes.

## State on 2026-12-11 (offer rows, decision 0040)
0.6.2 released. The owner chose design ج for offers: one short row per supplier, tap for a bottom sheet with every detail and one main action. Built on claude/project-thread-6bkvu8; tested only with fakes.

## State on 2026-12-11 (0.6.2 work, decision 0039)
The owner's list after 0.6.1:
- needs picked from the goods-and-services table with unit and «نقدی/تهاتری»;
- supplier scope and area with the three best suggestions;
- the expert recording party steps;
- hard delete with a history line;
- clear offer buttons;
- real error causes;
- icons.

Built on branch claude/project-thread-6bkvu8 with migration 0026. Gate green with e2e, tested only with fakes. Waiting for the owner's answer on the four-eyes card for brokerage signatures (built with the recommended option).

## State on 2026-12-11 (0.6 core reset, decision 0037)
The CEO meeting chose «جایگزینی هسته» and the owner answered every decision card (see 0037). The case board, template tasks, RFQ, quotes, proformas and child cases are gone. Work is now نیاز → پیشنهاد (versioned) → توافق (five fixed steps that move on by themselves), with a brokerage contract per party (both sides), commercial-manager approval of small cash purchases, and «کارهای من» from providers. The pilot switches (liquidity, investors, dispute ladder) are off by default. Gate green with e2e, tested only with fakes. Next: the commercial manager reviews it with a sales expert on a phone; then the staff guide in docs/guide is rewritten for the new flow.

## State on 2026-12-08 (0.1.1 live, 0.2 started)
0.1.1 runs on the owner's ParsPack server (62.3.41.30, IP only) and the owner tested it. Two product meetings are in the Claude Doc «جلسهٔ نسخهٔ بعد تهاتر»; owner decisions there (section 9): CI signing in git with a second key, quote = both directions from one menu («منوی رستوران»), party only accepts or rejects a quote, prices from finance's price list, no barter cap per project, disputes opened by both parties and staff. Plan: 0.2 + new, fixed categories, manual dispute, RTL pickers (0020), CI signing; 0.3 project wizard, photos/CAD, currencies, menu; 0.4 tasks; 0.5 dynamic contract + two-sided monitoring; 0.6 roles.

## Earlier: after step ب
Delivery chain built (0012, 0014): release build + phone signing page + append-only publish; root updater (signature, backup, blue/green with three /up checks, auto rollback, Bale); Settings → «به‌روزرسانی» with file upload and backup/drill/heartbeat status; installer, hardened systemd, Nginx, nightly backup, weekly restore drill, heartbeat. Not yet on a real server. The owner's phone signing key (fingerprint d0:1d:c6:f1:ee:c0:c5:39) is in deploy/release-keys.pem.

## Earlier: after step الف
Standard stack in place (decision 0013): Express 5, Inertia 3 pages on named routes, Kysely on MariaDB with generated types, Vite, Vitest with one database per worker, real @types/react. One company: org_id and orgs are gone; party-scope tests replace the tenant tests. Gate green: typecheck, schema types current, 50 tests on MariaDB, first load 127.6 KB gzip of 220 KB, map current, browser test at 390×844 and desktop (26 screenshots).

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
- Tested only with fakes: Bale messages (fake notifier), systemd and Nginx (fake machine in updater tests), the signing page (headless Chromium, not a phone), the server (local process on a local MariaDB), the browser (headless Chromium). No real server, no real Bale bot, no real phone yet.
- Not built: Android/iOS shell (Capacitor), Bale chat-id linking page, a staff notifications page, notary/registry integrations, bank payment links, reports export to Excel.

## Next (decided 2026-12-07: 0011, 0012)
1. (done 2026-12-07, PR from claude/project-thread-qraedx) Stack migration (0011 → 0013).
2. (done) Persian date picker; Vazirmatn self-hosted.
3. (done 2026-12-07, branch claude/delivery-chain-…) Delivery chain (0012, 0014): publish-release script → append-only releases branch + tag + SHA256SUMS + Ed25519 signature; settings «به‌روزرسانی» page (admin, records a request only); root updater with signature check, backup, blue/green with three /up checks, auto rollback, report on the page and in Bale; upload a release file when GitHub is cut off; installer + hardened systemd + Nginx; nightly mariadb-dump with restore drill; heartbeat. Versions and tags only when the owner says «نسخه بساز».
4. Server setup page for the owner's phone (playbook §5.10) — server in Iran, GitHub reachable, no domain yet.

## Open (owner)
1. Lawyer: replace the sample contract texts (0008) and review the investor contracts and licensing (0005).
2. Business numbers: tier limits, penalties (0007), profit share, discount curve, retention, dispute step days (0009).
3. Screen words after interviews (0004).
4. Hosting and backup provider; domain; Bale bot token.

## Log
- 2026-12-08 0.4 phase 6 (0035): v1 boards removed (BARTER_BOARD / PURCHASE_BOARD), portal requests open a request case with the first need card, «درخواست‌های رسیده», staff guide docs/guide/staff-guide.md.
- 2026-12-08 0.4 phase 5 (0034): deal case per winning supplier (starts at assessment, legs from the winning quotes), cards resolved at signing and given back on cancel, request closes by itself, committee limit with automatic approval (template v3), draft contract on the portal.
- 2026-12-08 0.4 phase 4 (0033): builder's brokerage contract (four eyes; gates the deal and the suppliers' names), property valuation with a last valid day (gates asset shares), referrer commission journal at the first contract signature.
- 2026-12-08 0.4 phase 3 (0032): request for quotes per need card (barter and cash), technical offer, finance price review, builder compares quotes by number on the portal, award marks the card's winner.
- 2026-12-08 0.4 phase 2 (0031): party profile and contacts, referrer role with commission and portal view, score per role (builder/supplier axes), project facts, unit open to trade.
- 2026-12-08 0.4 phase 1 (0030), branch claude/project-thread-83zrtr: a case starts as a request (project, need cards, chosen experts, no counterparty); board in four phases; template v2 with auto/note tasks; deal, quote and RFQ wait for their phase; role «کارشناس پذیرش»; migration 0018 empties the test data (owner's word: everything so far is test data). Gate and e2e green. Not released: waits for the owner's test and «نسخه بساز».
- 2026-12-08 0.3 phase 7 (0029): «اتصال بله» with an eight-digit code to the bot (hashed, 15 min, guessing stops), «اعلان‌ها» page with unread count, Excel export of cases, obligations, tasks and balances from the dashboard.
- 2026-12-08 0.3 phase 6 (0028): eight-step contract builder («مثل قرارداد قبلی», clause numbers, special clause → legal review), public verification code, amendments accepted by every party in the portal; «دریافت شد», progress reports, 7/3/1-day alerts, health score, printable monthly report with a monthly notice.
- 2026-12-08 0.3 phase 5 (0027): free tasks with assignee, deadline, priority, checklist, link and repeat; Bale/in-app reminders once per kind; «امروز» views (mine, given, team), case free tasks, late tasks on the dashboard.
- 2026-12-08 0.3 phase 4b (0026): currencies with finance's rate of the day (prices and deal legs in USD/EUR/AED, «تسویهٔ ارزی» posts the difference), and menu item options that move the quoted price.
- 2026-12-08 0.3 phase 4a (0025): files with labels, CAD types by first bytes, 85 MB raw upload, plans inherited by floor, menu photos; project wizard with floor table and a project page.
- 2026-12-08 0.3 phase 3 (0024): Settings → «نقش‌ها» makes new roles (copy from a ready role, tick permissions, sensitive ones marked) and changes or resets a ready role's permissions; resolved per request.
- 2026-12-08 0.3 phase 2 (0023): Settings → «قراردادها» (templates and clauses, versions approved by a second person), «فهرست قیمت» (prices.write), case tab «پیش‌فاکتور» as a menu with cart and balance; the party accepts or rejects in the portal; accepted → deal legs.
- 2026-12-08 owner: every remaining feature goes into the next version (0.3), in phases; tell the owner when it is ready for «نسخه بساز». 0.3 phase 1: «+ طرف تازه» / «+ پروژه تازه» inside every party and project picker (QuickCreate.tsx), also when the list is empty; dialogs render through a portal so a nested form never submits the outer one.
- 2026-12-08 owner said «نسخه بساز»: 0.2.0, phone-signed (servers trust only the phone key until the one-time root step after installing it).
- 2026-12-08 0.2 step 5: CI signing (0022): workflow, phone page section 3 for the CI key, updater refreshes keys and root tools after install. CI public key aa:30:a4:4e:90:0b:f1:bd added 2026-12-08 (secret set by the owner; not visible from here).
- 2026-12-08 0.2 step 4: staff record a dispute by hand (4-step wizard, channel in the record); a party's button reads «اعتراض دارم».
- 2026-12-08 0.2 step 3: «+ جدید» on every page (round button on phone, top of side menu on desktop); cards open the owning page with ?new=1.
- 2026-12-08 0.2 step 2: fixed category tree, two-tap picker, Settings → «دسته‌بندی‌ها» (0021).
- 2026-12-08 0.2 step 1: cards and bottom sheets replace every drop-down (0020).
- 2026-12-07 phases 0–6 built; gate and e2e green; repository packaged for the owner.
- 2026-12-07 owner: single company, separate repo, standard stack before server, updates from settings (0011, 0012).
- 2026-12-07 step الف: standard stack (0013), one company, party-scope tests; gate and e2e green on MariaDB.
- 2026-12-07 step ب: delivery chain (0014); signing key on the owner's phone; gate and e2e green.
- 2026-12-07 design meeting (UI, UX, writing, dashboard/icons); work 1: Tabler icons through one door, a menu per role with counts, manager home «داشبورد» (0015). Step ج paused on its branch (first-run page, setup code, first-boot script; phone setup page not built).
- 2026-12-07 Settings → «ظاهر»: night mode per person, company main colour from eight checked colours (0016).
- 2026-12-07 work 2: one card anatomy (status pill, icon facts), dashboard number cards, obligations bar fixed, about 30 subtitles and explanations cut.
- 2026-12-07 work 3: offline strip keeps the page, queued evidence marked on its card, proof starts at the camera, inspector accept with 6 s undo.
- 2026-12-07 identity and roles (0017): name, logo, four ready fonts or your own by weight; viewer role, account off/on, new password, roles page.
- 2026-12-07 new look «تیره و پرانرژی» (0018): night first, lime, bento dashboard with ring and count-up, sliding switches, floating bar, short motion.
- 2026-12-07 UX writing pass: about 250 strings cut or turned into icon rows and status pills across all pages; 12 server messages shortened.
- 2026-12-07 corner ladder (0019): cards 20 px, buttons, fields and rows 12 px, only pills and switches round; pastel day tried and turned down (PR 10 closed).
- 2026-12-07 step ج: phone setup page (deploy/setup/server-setup.html) makes the user-data text; first boot pairs in Bale, asks for the deploy key, installs the newest signed release; /setup takes the Bale code and makes the admin. Tested without a real server. Next: «نسخه بساز» then the first real server.
- 2026-12-07 first real server (ParsPack, Ubuntu 24.04): 0.1.0 stopped at Nginx (http2 on needs 1.25.1) and the slot folder was 0700; fixed in 0.1.1; install.sh tried end to end in a container with a stub systemctl.
- 2026-12-08 0.3.0 (phases 1–7) asked with «نسخه بساز»; the first CI gate failed on the runner (no mariadb-dump, no git identity in the publish test); fixed, then the release workflow was run again.
- 2026-12-08 0.3.0 published but hidden on the server: its updater (0.1.1) trusts only the phone key and never re-checks a refusal. Owner got the one-time root line plus a refusal reset; updater now re-checks a refusal when the trusted keys change (ships with the next version).
- 2026-12-09 owner tested 0.4.0: process still not real. Review doc «بازبینی فرآیند پرونده» (one case timeline, a flowchart per need, contracts that bind several needs, 3-step case wizard) waits for the owner's go. First fix done: «ثبت امضای سازنده» takes the signed scan (doc kind contract, on the request) and the signing day (migration 0023); the old past-tense button is gone.
- 2026-12-09 owner approved the whole review by tap, plus: linked separate contracts, my document list, fresh install (no migration). Built 0.5 (0036): one timeline, card flowcharts (staff and portal), contracts over several cards and linked contracts (0024), three-step case wizard at /case-wizard, case documents checklist.
- 2026-12-29 domain (0049): owner chose pollll.ir; Settings → «به‌روزرسانی» → «دامنه» queues a request, the root updater runs tahator-domain (DNS check, Let's Encrypt webroot, cert links, nginx -t, domain.json); tested with stubs only. Brand rename waits on the owner.
- 2027-01-01 owner chose «بله، نسخه بساز»: PR 58 merged, 0.7.1 (domain section, appearance fixes of 0050, two-line deal names).
