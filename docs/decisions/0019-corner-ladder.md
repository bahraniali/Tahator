# 0019 One corner ladder

Date: 2026-12-07. The owner said button corners were too round and did not match the cards. The look of 0018 stays; only corners change (a pastel day look was tried and turned down).

## Decision
- Two sizes only: cards and tiles 20 px (`rounded-card`); buttons, fields, rows and chips 12 px (`rounded-ctl`). Replaces «cards 22 px, buttons 16 px» in 0018.
- Fully round only for status pills, badges and the sliding switch.
- A box inside a box takes the outer radius minus the padding.

## Why
Two steps read as one family; buttons stop looking like pills next to the status pills that carry meaning.
