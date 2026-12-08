# 0036 One timeline per case, a flowchart per need, the case wizard, linked contracts

Date: 2026-12-09. 0.5, after the owner tested 0.4.0 and asked for a process review (Claude Doc «بازبینی فرآیند پرونده»).

## Why
The owner found two timelines confusing (the request's four phases, plus each deal case's own stages). Work really moves card by card, not case by case. Creating a case took one need, so the rest came later, one at a time.

## Decision
- **One timeline per case.**
  - A request shows ثبت پرونده، قرارداد کارگزاری و ارزیابی، تأمین نیازها («n از m نیاز به قرارداد رسید»)، بستن.
  - A purchase shows the same without the brokerage step.
  - A contract (a deal case under a request) shows only its own steps after the request's intake.
  - The phase stepper is gone from the page. Phases still decide which tabs open.
- **A flowchart per need card** (`server/src/domain/board/needFlow.ts`):
  - The steps are استعلام › پیشنهادها › برنده › قرارداد › تحویل.
  - Each card shows its step, who it waits on and the next step.
  - Past its winner, a card follows the stage of its contract, or of the case itself for a purchase.
  - On the portal the builder sees the same step in plain words, never a supplier's name.
- **«قرارداد» replaces «پرونده فرزند / معامله با X» in the UI.**
  - The storage stays a deal case under the request.
  - A request whose cards went into contracts hides its own deal, contract, obligation and quote tabs.
  - A contract hides needs, RFQ and quote tabs, and shows its request, its cards and its linked contracts.
- **Several cards in one contract; linked contracts.**
  - The expert ticks won cards and builds their contract in one tap.
  - Cards of one winner share one contract.
  - When the ticked cards have several winners, each winner gets its own contract, and the contracts share `cases.contract_group` (migration 0024). This was the owner's choice: «دو قرارداد جدا ولی به‌هم‌بسته».
  - A gate on the contract stage keeps a linked contract out of execution until every active contract of its group is signed. A cancelled one stops holding the others.
- **Case wizard** (`/case-wizard`), in three steps:
  1. Builder and project. A builder with one project gets it. Experts are chosen here too.
  2. Need cards as tabs [نیاز ۱][نیاز ۲][+].
  3. Documents.
  - The documents step follows the owner's choice of list: deed and permit are kept on the project, the id card on the builder, and a purchase asks only for the id card.
  - Documents are optional. A missing one shows as «مدارک: n کم است» on the case.
  - The unfinished guide is kept on the device, without files.
- **Mandate signature** (migration 0023):
  - «ثبت امضای سازنده» takes the signed scan (doc kind `contract`) and the signing day.
  - The past-tense button is gone.
- Existing test data is not migrated. The owner chose a fresh install.

## Not done
- A shared RFQ for several cards. Cards are still quoted one by one; they can be merged at the contract.
