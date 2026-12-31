# 0050 Every size, day and night in the browser test; field edges at 3:1

Date: 2026-12-31. The owner pasted a general design prompt and asked what to learn from it. The look of 0018 and 0019 stays; the owner
said yes to two things: fix the concrete faults, and test at more sizes and by day.

## Decision
- **Field edge.** A new token `--color-field` draws the edge of everything a person types in or opens (inputs, text areas, pickers): at
  least 3:1 on every surface, day and night, checked in appearance.test.ts. `--color-line` (about 1.3:1) stays for cards and dividers.
- **Muted text on the soft brand tint** turns to full ink (one rule in app.css); by night it was under 4.5:1.
- **Side menu.** 256 px wide; its last row shows «حساب من», the sun or moon alone, and «خروج». The phone menu keeps the word.
- **Lists.** A DataList row that opens something has a real button on its first column (keyboard, screen reader); the whole row still taps.
- **Undo in a toast** is a 44 px target.
- **Browser test.** After the flows, 11 staff pages and 3 portal pages are opened at 320, 390, 768, 1366 and 1920 px by day, and at 320,
  768 and 1920 by night. Each must not scroll sideways, must have no control cut by the edge of the screen or side menu, and must pass
  axe. Six of them are also kept as approved screenshots (50-*).

## Consequences
The sideways-scroll check now counts on desktop too. Sizes run four side by side to keep the test short.
