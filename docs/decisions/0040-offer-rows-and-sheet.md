# 0040 Offers as one short row per supplier, with a detail sheet

Date: 2026-12-11. After 0.6.2, the owner said the offer card still read as a pile of same-weight links and asked for a UX/UI discussion with
several designs. Three were drawn on a design canvas: الف (one main action, the rest under «⋯»), ب (fixed zones with an action bar),
ج (compact rows and a bottom sheet). The owner chose ج («ج خیلی مناسبه»).

## Decision
- On a need, each supplier is one row of at least 64 px: name, total and delivery days, one status chip
  (تازه, منتظر سازنده, پسندید, نپسندید, پس گرفته شد) and a chevron. Rows are sorted cheapest first; a taken-back offer goes last.
- Tapping a row opens a bottom sheet on the phone (a centred dialog on wide screens) with the whole offer:
  - the big total, the facts, the scope and change notes, the file;
  - the price review as one three-part control (مناسب, گران, ارزان);
  - one full-width main action for where the offer stands: «فرستادن برای سازنده», then «پسندید / نپسندید», then «ساختن توافق با …»;
  - «نسخهٔ تازه» and «پس گرفتن» as two equal secondary buttons below it;
  - older versions folded, and «بستن».
- The «کار بعدی» card above still holds the bulk actions (send all new offers, make the agreement), so the common path needs no sheet.
- `Dialog` gets a `sheet` variant with a handle and a close button; other dialogs are unchanged.

## Why
A list of comparable rows lets the expert compare prices at a glance (the decision they make most), and the sheet gives each action room
and a clear order without crowding the list. One primary button per state follows the platform guidelines for a single main action.

## Never
- Shows one supplier's offer to another (the page is staff only; the portal is unchanged).
- Puts a destructive action as the main button.
