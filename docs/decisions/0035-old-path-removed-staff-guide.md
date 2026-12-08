# 0035 The old path is removed; portal requests feed the new request; staff guide

Date: 2026-12-08. 0.4 phase 6.

## Decision
- **Old boards removed.** The 0.3 boards (`BARTER_V1`, `PURCHASE_V1`) and the fallback that guessed a stage's phase from its key are removed from the code. Migration 0018 removed every case that used them, and stored template versions stay in the database as history.
  - The current boards are `BARTER_BOARD` (stored as version 3) and `PURCHASE_BOARD` (version 2).
- **Portal requests merged into the new request.**
  - The «درخواست‌ها» page stays as the inbox of what parties send from the portal. It is renamed «درخواست‌های رسیده» so it is not confused with a request case.
  - «باز کردن پرونده» on a builder's need or a cash purchase now opens a request case whose first need card is that request: its title, category, rough value and description.
  - A builder with exactly one project gets that project. Otherwise the expert chooses.
  - A supplier's offer still opens a case on the supplier side, with no card.
- **Staff guide.** `docs/guide/staff-guide.md` (Persian) walks each role through the four phases, from intake to settlement.
