# 0023 Contract library, price list and the menu quote

Date: 2026-12-08. The owner asked for contracts and pre-contracts in Settings and a quote built "like ordering from a restaurant menu" (meeting 2 §8–9: prices from finance's list, discount within a cap, the party only accepts or rejects).

## Decision
- Settings → «قراردادها»: templates (barter, purchase, pre-contract, quote) and a clause library. A change is a new version with status pending; someone with contracts.write other than its author approves or rejects it. Drafts use the newest approved version. Templates insert placeholders and clauses by tap (`{{clauses}}` = clauses on by default, `{{clause:key}}` = one clause). A clause's numbers are parameters (`{{pct}}`), edited as fields.
- Settings → «فهرست قیمت» (new permission prices.write, finance and admin): a dated cash and barter price per catalog item with a discount cap; a new price is a new row.
- Case tab «پیش‌فاکتور» (tables `proformas`, `proforma_lines`; `quotes` is the RFQ table): menu sections, − / + counters, share slider for the party's assets, cash, and a cart bar with the barter balance. A discount above the cap holds the quote until prices.write approves (not its author). Sending freezes the text (SHA-256). The party sees only quotes sent to it (SQL filter) and accepts or rejects. «تبدیل به معامله» adds the lines as legs to the case's draft deal; a package's legs are scaled to the quoted price; what the party gives goes to the one supplier in the cart, else to the company.
- Existing servers keep their version-1 barter and purchase templates (clauses written inline); new versions can use `{{clauses}}`.

## Not yet
Item options with price changes (brand, grade, place), photos on menu cards and «سفارش قبلی این طرف» come with the catalog photos work; the eight-step dynamic contract builds on this library.
