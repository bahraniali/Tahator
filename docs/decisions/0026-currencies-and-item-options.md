# 0026 Currencies with a rate of the day, and menu item options

Date: 2026-12-08. Meeting 1 (imported goods priced in dollars or dirhams) and meeting 2 (menu items with colour and size), planned for 0.3 phase 4.

## Decision
- The ledger stays in rials. A foreign amount keeps its currency, its amount in the smallest unit (`*_minor`, BIGINT) and the rate it was booked at (`rate_rials`).
- Settings → «واحدهای پول»: USD, EUR and AED are there but off; settings.write switches a currency on or adds one. Finance (prices.write) types the rate of a day in toman; rates are never edited, and no online rate service is trusted. The rate on a day is the newest one on or before it; a future day is refused.
- A price in the list may be in a currency; each day it is turned into rials at that day's rate, and an item without a rate that day has no price.
- A deal leg may be in a currency: it is converted at today's rate when added, and the contract text shows «X دلار به نرخ Y». When the leg is settled, finance (ledger.write) posts the difference against the booked rate once, as a journal of kind `fx` with ref `fx:leg:<id>` («سود و زیان ارزی»); the giver is credited and the receiver debited, and the journal sums to zero. This is allowed only after the committee approves the deal.
- A catalog item may have options in groups (colour, size, brand). Each option moves the list price by −50 % to +100 % (`delta_bp`). A quote line picks at most one option per group; its price is list × (1 + Σ delta). The same item with other picks is a separate line. The picks are written in the quote text and the deal leg title. Options are switched off and never deleted.

## Not done
- Automatic daily rates (needs a trusted source the owner chooses).
- Options with their own stock or their own supplier.
