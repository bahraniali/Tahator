# Routes by controller (← pages that call them)

## `server/src/http/controllers/core.ts`

- assets.create ← Pages/Projects.tsx
- assets.list ← Pages/case/DealPanel.tsx
- assets.tradable ← Pages/ProjectShow.tsx
- auth.login ← Pages/Login.tsx
- auth.logout ← Components/Shell.tsx
- auth.me
- bale.start ← Pages/Bale.tsx
- bale.status ← Pages/Bale.tsx
- bale.unlink ← Pages/Bale.tsx
- board.show
- cases.addNeed ← Pages/CaseShow.tsx
- cases.addParty ← Pages/CaseShow.tsx
- cases.advance ← Pages/CaseShow.tsx
- cases.back ← Pages/CaseShow.tsx
- cases.create ← Pages/Board.tsx
- cases.exit ← Pages/CaseShow.tsx
- cases.experts ← Pages/CaseShow.tsx
- cases.hold ← Pages/CaseShow.tsx
- cases.project ← Pages/CaseShow.tsx
- cases.show
- cases.type ← Pages/CaseShow.tsx
- categories.active ← Pages/Categories.tsx
- categories.add ← Pages/Categories.tsx
- categories.list ← Components/CategoryPicker.tsx
- documents.download ← Components/Files.tsx, Components/Obligation.tsx, Pages/case/ProformaPanel.tsx
- documents.list ← Components/Files.tsx
- documents.put
- documents.upload ← lib/offline.ts
- experts.options ← Components/RequestParts.tsx
- inbox.today
- nav.counts ← Components/Shell.tsx
- needs.drop ← Pages/CaseShow.tsx
- needs.update ← Pages/CaseShow.tsx
- notifications.list
- notifications.read ← Pages/Notifications.tsx
- offerings.create ← Pages/Catalog.tsx
- offerings.list
- parties.contactAdd ← Pages/Parties.tsx
- parties.contactRemove ← Pages/Parties.tsx
- parties.create ← Components/QuickCreate.tsx
- parties.list ← Components/QuickCreate.tsx, Pages/Investors.tsx, Pages/case/RfqPanel.tsx
- parties.portalUser ← Pages/Parties.tsx
- parties.profile ← Pages/Parties.tsx
- parties.reveal ← Pages/Parties.tsx
- parties.show
- projects.create ← Components/QuickCreate.tsx
- projects.facts ← Pages/ProjectShow.tsx
- projects.list ← Components/QuickCreate.tsx, Pages/Investors.tsx
- projects.progress ← Pages/Projects.tsx
- projects.show
- projects.units ← Pages/ProjectShow.tsx
- projects.wizard ← Pages/ProjectWizard.tsx
- requests.create ← Pages/Requests.tsx
- requests.list
- requests.openCase ← Pages/Requests.tsx
- roles.active ← Pages/Roles.tsx
- roles.create ← Pages/Roles.tsx
- roles.reset ← Pages/Roles.tsx
- roles.save ← Pages/Roles.tsx
- roles.show ← Pages/Users.tsx
- tasks.state ← Pages/CaseShow.tsx
- todos.check ← Components/Todos.tsx
- todos.create ← Components/Todos.tsx
- todos.list ← Components/Todos.tsx
- todos.people ← Components/Todos.tsx
- todos.state ← Components/Todos.tsx
- todos.tick ← Components/Todos.tsx
- todos.update ← Components/Todos.tsx
- users.active ← Pages/Users.tsx
- users.create ← Pages/Users.tsx
- users.list
- users.password ← Pages/Users.tsx
- users.roles ← Pages/Users.tsx

## `server/src/http/controllers/deals.ts`

- contracts.amend ← Pages/case/ContractBuilder.tsx
- contracts.builder ← Pages/case/ContractBuilder.tsx
- contracts.draft ← Pages/case/ContractBuilder.tsx
- contracts.legal ← Pages/case/ContractPanel.tsx
- contracts.preview ← Pages/case/ContractBuilder.tsx
- contracts.register ← Pages/case/ContractPanel.tsx
- contracts.sign ← Pages/case/ContractPanel.tsx
- contracts.templates
- contracts.verify
- currencies.active ← Pages/Currencies.tsx
- currencies.add ← Pages/Currencies.tsx
- currencies.list ← Components/Currency.tsx
- currencies.rate ← Pages/Currencies.tsx
- deals.addLeg ← Pages/case/DealPanel.tsx
- deals.balance ← Pages/case/DealPanel.tsx
- deals.committee ← Pages/case/DealPanel.tsx
- deals.create ← Pages/case/DealPanel.tsx
- deals.forCase ← Pages/case/DealPanel.tsx
- deals.guarantee ← Pages/case/DealPanel.tsx
- deals.lockAssets ← Pages/case/DealPanel.tsx
- deals.removeLeg ← Pages/case/DealPanel.tsx
- deals.valuation ← Pages/case/DealPanel.tsx
- guarantees.release ← Pages/case/DealPanel.tsx
- ledger.accounts
- ledger.deal
- legs.fxSettle ← Pages/case/DealPanel.tsx
- library.clause ← Pages/ContractLibrary.tsx
- library.clauseVersion ← Pages/ContractLibrary.tsx
- library.decide ← Pages/ContractLibrary.tsx
- library.show
- library.template ← Pages/ContractLibrary.tsx
- options.active ← Components/OfferingOptions.tsx
- options.add ← Components/OfferingOptions.tsx
- options.list ← Components/OfferingOptions.tsx
- parties.score ← Pages/Parties.tsx
- portal.amendDecide ← Pages/Portal.tsx
- portal.proformaDecide ← Pages/Portal.tsx
- prices.list
- prices.set ← Pages/Prices.tsx
- proformas.approve
- proformas.convert
- proformas.create ← Pages/case/ProformaPanel.tsx
- proformas.line ← Pages/case/ProformaPanel.tsx
- proformas.menu ← Pages/case/ProformaPanel.tsx
- proformas.ofCase ← Pages/Portal.tsx, Pages/case/ProformaPanel.tsx
- proformas.removeLine ← Pages/case/ProformaPanel.tsx
- proformas.send
- proformas.show ← Pages/Portal.tsx, Pages/case/ProformaPanel.tsx
- proformas.withdraw
- rfqs.award ← Pages/Rfq.tsx
- rfqs.create ← Pages/case/RfqPanel.tsx
- rfqs.quote ← Pages/Portal.tsx, Pages/Rfq.tsx
- rfqs.reviewPrice ← Pages/Rfq.tsx
- rfqs.show ← Pages/Portal.tsx

## `server/src/http/controllers/execution.ts`

- cases.report
- deals.retention ← Pages/case/ObligationsPanel.tsx
- disputes.breach
- disputes.bundle ← Pages/Disputes.tsx
- disputes.candidates ← Pages/Disputes.tsx
- disputes.close ← Pages/Disputes.tsx
- disputes.escalate
- disputes.list
- disputes.open ← Components/Obligation.tsx, Pages/Disputes.tsx
- disputes.resolve ← Pages/Disputes.tsx
- disputes.show
- obligations.evidence ← lib/offline.ts
- obligations.forCase ← Pages/case/ObligationsPanel.tsx
- obligations.forDeal
- obligations.mine
- obligations.progress ← Components/Obligation.tsx
- obligations.received ← Components/Obligation.tsx
- obligations.review ← Components/Obligation.tsx
- reports.export ← Pages/Reports.tsx
- reports.summary

## `server/src/http/controllers/index.ts`


## `server/src/http/controllers/pages.ts`


## `server/src/http/controllers/portal.ts`

- cases.child ← Pages/case/DealPanel.tsx
- intermediary.full ← Pages/case/DealPanel.tsx
- intermediary.guarantee ← Pages/case/DealPanel.tsx
- investors.contribute ← Pages/Investors.tsx
- investors.limits ← Pages/Investors.tsx
- investors.overview
- liquidity.buyback
- liquidity.intermediary
- liquidity.list
- liquidity.offer ← Pages/Liquidity.tsx
- liquidity.request ← Pages/Portal.tsx
- liquidity.transfer
- portal.case
- portal.export ← Pages/Portal.tsx
- portal.home
- portal.request ← Pages/Portal.tsx
- positions.close ← Pages/Investors.tsx
- requests.matches ← Pages/Requests.tsx

## `server/src/http/controllers/system.ts`

- appearance.brand ← Pages/Appearance.tsx
- appearance.show
- brand.font
- brand.logo
- identity.font ← Pages/Appearance.tsx
- identity.fontFile
- identity.fontRemove ← Pages/Appearance.tsx
- identity.logo
- identity.logoRemove ← Pages/Appearance.tsx
- identity.name ← Pages/Appearance.tsx
- setup.complete ← Pages/Setup.tsx
- setup.status
- updates.cancel ← Pages/Updates.tsx
- updates.install ← Pages/Updates.tsx
- updates.rollback ← Pages/Updates.tsx
- updates.show
- updates.upload

## Domain modules used by controllers

- `server/src/domain/auth/auth.ts` ← core.ts
- `server/src/domain/auth/roles.ts` ← core.ts
- `server/src/domain/board/cases.ts` ← core.ts, deals.ts, execution.ts
- `server/src/domain/board/fractional.ts` ← portal.ts
- `server/src/domain/board/inbox.ts` ← core.ts
- `server/src/domain/board/navCounts.ts` ← core.ts
- `server/src/domain/board/requestCase.ts` ← core.ts
- `server/src/domain/board/templates.ts` ← core.ts
- `server/src/domain/catalog/catalog.ts` ← core.ts
- `server/src/domain/catalog/categories.ts` ← core.ts
- `server/src/domain/catalog/options.ts` ← deals.ts
- `server/src/domain/catalog/prices.ts` ← deals.ts
- `server/src/domain/context.ts` ← core.ts, pages.ts
- `server/src/domain/contracts/contracts.ts` ← deals.ts
- `server/src/domain/contracts/library.ts` ← deals.ts
- `server/src/domain/deals/deals.ts` ← deals.ts, execution.ts
- `server/src/domain/deals/quotes.ts` ← deals.ts
- `server/src/domain/disputes/disputes.ts` ← execution.ts
- `server/src/domain/documents/access.ts` ← core.ts
- `server/src/domain/documents/documents.ts` ← core.ts
- `server/src/domain/execution/monitoring.ts` ← execution.ts
- `server/src/domain/execution/obligations.ts` ← execution.ts
- `server/src/domain/ledger/currencies.ts` ← deals.ts
- `server/src/domain/ledger/ledger.ts` ← deals.ts
- `server/src/domain/liquidity/capital.ts` ← portal.ts
- `server/src/domain/liquidity/liquidity.ts` ← portal.ts
- `server/src/domain/notifications/bale.ts` ← core.ts
- `server/src/domain/notifications/notifications.ts` ← core.ts
- `server/src/domain/parties/parties.ts` ← core.ts
- `server/src/domain/portal/portal.ts` ← portal.ts
- `server/src/domain/procurement/procurement.ts` ← deals.ts
- `server/src/domain/projects/projects.ts` ← core.ts
- `server/src/domain/qualification/qualification.ts` ← core.ts, deals.ts
- `server/src/domain/register.ts` ← index.ts
- `server/src/domain/reports/export.ts` ← execution.ts
- `server/src/domain/reports/reports.ts` ← execution.ts
- `server/src/domain/requests/matching.ts` ← portal.ts
- `server/src/domain/requests/requests.ts` ← core.ts, portal.ts
- `server/src/domain/system/appearance.ts` ← system.ts
- `server/src/domain/system/firstRun.ts` ← system.ts
- `server/src/domain/system/identity.ts` ← system.ts
- `server/src/domain/system/updates.ts` ← system.ts
- `server/src/domain/tasks/todos.ts` ← core.ts
