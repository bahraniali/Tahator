# 0020 Cards and sheets instead of drop-downs

Date: 2026-12-08. The owner sent a phone screenshot: Android draws the native drop-down left-to-right, and lists are hard to tap. Product meeting 2 set the rule below.

## Decision
- No native `<select>` anywhere. `Select` in client/src/Components/ui.tsx decides by the number of choices:
  - up to 4: inline cards (a radio group), one tap;
  - 5 or more: a field-looking button that opens a bottom sheet of large rows; search from 10.
- «انتخاب کنید» is a prompt, never a choice; any other placeholder («همه نقش‌ها») is a real choice with the empty value.
- The date is three sheet pickers (day grid, month grid, year grid), Persian calendar.
- Every sheet is `dir="rtl"`, rows are at least 48 px, the chosen row carries a check; it closes on choice, on the backdrop or on «بستن».
- A field that holds a picker is a named group, not a `<label>`, so each card keeps its own name.
- A form with more than 5 fields becomes a wizard (rolled out page by page from 0.2).

## Why
One tap instead of open-scroll-tap, the same look on every phone, and RTL everywhere.
