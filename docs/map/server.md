# Server modules

## Domain

- `server/src/domain/alerts.ts` — Alerts — exports: alert
- `server/src/domain/auth/auth.ts` — Sign-in, sessions and users; what roles may do lives in roles.ts — exports: bootstrapCompany, isBootstrapped, createStaffUser, createPartyUser, setRoles, setUserActive, setUserPassword, LoginResult, login, actorFromSession, logout, listUsers
- `server/src/domain/auth/roles.ts` — Roles and what they may do (Settings → «نقش‌ها») — exports: READY_ROLES, resolveRoles, assignableRoles, rolesOverview, saveRole, resetRole, setRoleActive
- `server/src/domain/board/cases.ts` — Cases on the board — exports: CaseKind, TaskState, Side, CaseRow, TaskRow, GateCheck, registerGate, CLOSED, StageHook, onEnterStage, SkipRule, registerSkipRule, getCaseRow, assertCaseVisible, OpenCaseInput, openCase, addCaseParty, joinCase, setBarterType, setTaskState, TASK_STATE_LABEL, autoDone, gateBlockers, advanceStage, moveBack, sendBack, setHold, exitCase, endCase, board, casePartyNames, getCase, stageIndex
- `server/src/domain/board/fractional.ts` — Fractional barter — exports: createChildCase
- `server/src/domain/board/inbox.ts` — The «today» list — exports: InboxItem, InboxProvider, registerInboxProvider, todayInbox
- `server/src/domain/board/navCounts.ts` — The small numbers on the menu — exports: NavCounts, navCounts
- `server/src/domain/board/templates.ts` — Versioned board templates — exports: BarterType, BARTER_TYPES, TaskDef, StageDef, TemplateDef, BARTER_V1, PURCHASE_V1, DEFAULT_TEMPLATES, ensureDefaultTemplates, addTemplateVersion, latestTemplateId, templateDef
- `server/src/domain/catalog/catalog.ts` — Supplier catalog — exports: OfferingLineInput, createOffering, listOfferings, offeringLines
- `server/src/domain/catalog/categories.ts` — The fixed two-level category tree of goods and services — exports: CategoryKind, CategoryNode, listCategories, resolveCategory, topOf, addCategory, setCategoryActive
- `server/src/domain/catalog/options.ts` — Menu item options (decision 0026) — exports: OfferingOption, optionsOf, listOptions, addOption, setOptionActive, pickOptions
- `server/src/domain/catalog/prices.ts` — Finance's price list (Settings → «فهرست قیمت») — exports: PriceNow, pricesOn, priceList, setPrice
- `server/src/domain/context.ts` — The shared context every domain function receives — exports: StaffRole, Role, Permission, ROLE_PERMISSIONS, SENSITIVE_PERMISSIONS, ALL_PERMISSIONS, Actor, Notifier, Deps, can, requirePerm, requireStaff, nowIso, today, audit, notify
- `server/src/domain/contracts/contracts.ts` — Contracts — exports: DEFAULT_CONTRACT_TEMPLATES, ensureContractTemplates, listTemplates, draftContract, signContract, registerContract, amendContract, contractsOfDeal
- `server/src/domain/contracts/library.ts` — The contract library behind Settings → «قراردادها» — exports: LibraryKind, ClauseParam, TEMPLATE_PLACEHOLDERS, TEMPLATE_KEY_LABEL, DEFAULT_CLAUSES, ensureClauses, ClauseRow, approvedClauses, clauseText, clausesBlock, contractLibrary, proposeTemplate, proposeClause, decideLibrary
- `server/src/domain/deals/deals.ts` — Deals — exports: LegKind, DealKind, ValuationMethod, DealRow, LegRow, getDeal, dealOfCase, legsOf, isFractionalParent, dealIdsForCase, createDeal, LegInput, addLeg, removeLeg, dealBalance, balanceDeal, recordValuation, committeeDecide, lockAssets, commitDealShares, GuaranteeKind, addGuarantee, releaseGuarantee, getDealForCase
- `server/src/domain/deals/quotes.ts` — The quote («پیش‌فاکتور») — exports: QuoteStatus, LineInput, createQuote, quoteMenu, getQuote, quotesOfCase, setQuoteLine, removeQuoteLine, sendQuote, approveQuoteDiscount, decideQuote, withdrawQuote, convertQuote
- `server/src/domain/disputes/disputes.ts` — Disputes — exports: STEP_DAYS, STEP_NAME, OUTCOME_NAME, openDispute, escalate, recordBreach, ResolveInput, resolveDispute, closeDispute, disputeCandidates, listDisputes, showDispute, evidenceBundle
- `server/src/domain/documents/access.ts` — Decides whether an actor may read or attach files of an owner (party, project, asset, case, obligation, dispute, contract, catalog item) — exports: assertOwnerAccess
- `server/src/domain/documents/documents.ts` — Stores uploaded files encrypted on disk and serves them only through an audited read — exports: MAX_FILE_BYTES, OwnerType, DOC_KINDS, DocKind, sniffType, storeDocument, DocumentRow, documentMeta, readDocument, listDocuments
- `server/src/domain/execution/obligations.ts` — Execution and monitoring — exports: ObligationKind, ObligationRow, SERVICE_RETENTION_BP, getObligation, AcceptHook, onObligationAccepted, generateObligations, health, EvidenceInput, submitEvidence, reviewObligation, postDelivery, afterAccept, recomputeRelease, releaseRetention, obligationsForCase, obligationsForDeal, myInspections, obligationAlerts
- `server/src/domain/ledger/currencies.ts` — Currencies (Settings → «واحدهای پول») — exports: Currency, getCurrency, rateOn, toRials, convert, showForeign, listCurrencies, addCurrency, setCurrencyActive, setRate, settleFxLeg
- `server/src/domain/ledger/ledger.ts` — The ledger — exports: PostingInput, JournalInput, postJournal, balance, dealBalances, dealLedger, accountNames, accountsSummary
- `server/src/domain/liquidity/capital.ts` — The platform as a financial intermediary — exports: PLATFORM_PROFIT_SHARE_BP, Scope, PositionKind, poolCash, freeCapital, contribute, setLimit, checkExposure, openPosition, payFromPool, closePosition, platformGuarantee, investorsOverview
- `server/src/domain/liquidity/liquidity.ts` — Liquidity for suppliers who hold a share of a unit (or other asset) and need cash — exports: shareValue, suggestedDiscountBp, requestLiquidity, listLiquidity, makeOffer, executeLiquidity, startFullIntermediary
- `server/src/domain/parties/parties.ts` — People and companies that take part in deals (builders, suppliers, service providers, landowners, investors, buyers) — exports: PartyRole, PARTY_ROLES, PartyInput, validNationalId, createParty, listParties, findByNationalId, getParty, revealSealed, platformPartyId, assertParty, assertRole, roleLabel
- `server/src/domain/portal/portal.ts` — The party portal — exports: portalHome, portalCase, portalExport
- `server/src/domain/procurement/procurement.ts` — Cash purchasing (not barter) — exports: RfqItemInput, createRfq, submitQuote, getRfq, rfqOfCase, awardQuote
- `server/src/domain/projects/projects.ts` — Projects (buildings) and assets (units, ready properties, land, participation shares) that builders offer in deals — exports: AssetKind, ASSET_KINDS, createProject, setProgress, listProjects, createAsset, listAssets, freeShareBp, commitShare, UnitInput, addUnits, createProjectWithUnits, projectDetail
- `server/src/domain/qualification/qualification.ts` — Qualification — exports: AXES, Axis, Tier, SCORE_VALID_DAYS, TIER_LIMIT_RIALS, tierOf, currentScore, isQualified, scoreParty, penalize, partyProfile, limitBreaches
- `server/src/domain/register.ts` — Loads every domain module that registers gates, stage hooks, skip rules, inbox providers, schedulers or acceptance hooks
- `server/src/domain/reports/reports.ts` — The owner's summary — exports: summary
- `server/src/domain/requests/matching.ts` — Matching — exports: matchesFor
- `server/src/domain/requests/requests.ts` — Incoming requests (a supplier offering goods, a builder needing them, or a cash purchase) and opening a case from one — exports: Direction, RequestInput, createRequest, listRequests, openCaseFromRequest
- `server/src/domain/system/appearance.ts` — Appearance settings — exports: currentBrand, appearance, setBrand, themeCss
- `server/src/domain/system/firstRun.ts` — First run on a new server — exports: MAX_SETUP_TRIES, FirstRunStatus, firstRunStatus, FirstRunInput, completeFirstRun
- `server/src/domain/system/identity.ts` — The company's visual identity — exports: DEFAULT_COMPANY_NAME, MAX_LOGO_BYTES, MAX_FONT_BYTES, brandInfo, identity, setCompanyName, setLogo, removeLogo, setFont, setFontFile, removeCustomFont, logoFile, fontFile, fontCss
- `server/src/domain/system/updates.ts` — Settings → «به‌روزرسانی» — exports: MAX_RELEASE_BYTES, UpdateRequest, ServerChecks, updatesOverview, requestInstall, requestRollback, cancelRequest, uploadRelease
- `server/src/domain/tasks/todos.ts` — Free tasks (decision 0027) — exports: LinkType, Recur, TodoView, TodoInput, createTodo, updateTodo, setTodoState, addCheck, setCheck, listTodos, assignablePeople, lateTodos, todoReminders

## HTTP, database, worker, tools

- `server/src/cli.ts` — Server-side commands for setting up an installation (run by whoever deploys, never from the web)
- `server/src/db/db.ts` — Opens the MariaDB pool through Kysely and runs work inside transactions; the only module that creates database connections — exports: Row, Param, Q, DbConfig, dbConfigFromEnv, poolOptions, Db, idOf, changed
- `server/src/db/migrate.ts` — Applies SQL migrations forward-only and refuses a database that is newer than the code — exports: MIGRATIONS_DIR, MigrationFile, listMigrations, migrationsHash, migrate
- `server/src/db/schema.ts` — This file was generated by kysely-codegen — exports: Generated, AlertsSent, AppSettings, Assets, AssetShares, AuditLog, BoardTemplates, CaseEvents, CaseParties, Cases, CaseTasks, Categories, CommitteeDecisions, ContractClauses, Contracts, ContractTemplates, Currencies, CurrencyRates, DealLegs, Deals, DisputeEvents, Disputes, Documents, Evidence, ExposureLimits, Guarantees, Idempotency, Jobs, Journals, LeaderLocks, LiquidityRequests, Notifications, ObligationReviews, Obligations, OfferingLines, OfferingOptions, Offerings, Parties, PartyRoles, PartyScores, PositionAllocations, Positions, Postings, PriceList, ProformaLines, Proformas, Projects, Quotes, Requests, RfqInvites, RfqItems, Rfqs, Roles, Sessions, TodoChecks, TodoReminders, Todos, UserRoles, Users, Valuations, DB
- `server/src/http/app.ts` — The Express 5 app — exports: AppOptions, sendJson, cookies, readRaw, readBody, createApp, sendError, health
- `server/src/http/controllers/core.ts` — Routes for sign-in, users, parties, projects, assets, catalog, requests, the board, tasks, today list, documents and notifications — exports: sessionCookie, me
- `server/src/http/controllers/deals.ts` — Routes for phase 2
- `server/src/http/controllers/execution.ts` — Routes for phases 3 and 4
- `server/src/http/controllers/index.ts` — Loads every controller so its routes register; also loads the domain registrations
- `server/src/http/controllers/pages.ts` — Inertia pages
- `server/src/http/controllers/portal.ts` — Routes for phase 5 (the party portal) and phase 6 (liquidity, investors, intermediary positions, fractional children, matching)
- `server/src/http/controllers/system.ts` — Routes for Settings → «به‌روزرسانی»
- `server/src/http/inertia.ts` — The Inertia protocol on the server — exports: PageObject, InertiaShell
- `server/src/http/router.ts` — Registers handlers against the shared route table — exports: SESSION_COOKIE, Guard, Ctx, Result, RouteDef, on, allRoutes, callRoute, PageDef, REDIRECT_HOME, page, allPages, idParam, b
- `server/src/http/routes.ts` — Mounts every named route on Express — exports: mountRoutes
- `server/src/lib/async.ts` — Small helpers for running async callbacks over arrays one after another — exports: mapAsync, filterAsync, everyAsync
- `server/src/lib/crypto.ts` — Seals sensitive fields with AES-256-GCM, makes blind indexes for searching them, and hashes passwords — exports: AppKeys, deriveKeys, loadOrCreateAppKey, seal, unseal, sealBytes, unsealBytes, normaliseForIndex, blindIndex, toLatinDigits, hashPassword, DUMMY_HASH, verifyPassword, safeEqual, token, sha256
- `server/src/lib/errors.ts` — Error types that the HTTP layer turns into plain-language answers for the person on the screen — exports: DomainError, NotFound, Forbidden, Unauthenticated, ensure
- `server/src/lib/log.ts` — Structured one-line JSON logging to stdout (systemd journal collects it) — exports: Level, setQuietLogs, log
- `server/src/main.ts` — Starts the web server and the background worker in one process
- `server/src/version.ts` — The running version, read once from package.json and sent in the X-App-Version header of /up — exports: APP_VERSION
- `server/src/worker/jobs.ts` — The job queue — exports: JobHandler, registerJob, enqueue, acquireLeader, releaseLeader, runDueJobs, requeueMine
- `server/src/worker/notifier.ts` — Sends messages to the Bale messenger (the owner's chosen messenger) through its bot API — exports: BaleNotifier, NoNotifier, notifierFromEnv
- `server/src/worker/worker.ts` — The background worker loop — exports: Scheduler, registerScheduler, tick, startWorker
