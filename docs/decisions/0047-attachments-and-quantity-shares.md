# 0047 Attachments where a price comes from; coin, gold and currency shares by quantity at the price of the day

Date: 2026-12-15. The owner agreed to the product team's order (coin and currency shares by quantity first) and asked: «در دریافت قیمت از
تامین کننده، جایی که قیمت از پیش فاکتور می‌آد یا هر جایی که لازمه، امکان ضمیمه کردن تصویر پیش‌فاکتور باشه». Six places were proposed and
agreed («بله، موافقم»). The daily price source (typed by hand or read from outside) is still open; it is typed by hand until the owner says.

## Decision
- Attachments, through the existing encrypted, access-checked documents (new owner types, no new table):
  - `offer` (kind proforma): the supplier, and staff; the builder reads it once the offer was sent to it.
  - `offer_reply`: the builder's file with its answer; the builder and staff only, never the supplier.
  - `need` (photo): the builder writes; a supplier asked for a price on that item reads it.
  - `valuation` (appraisal), `price` (supplier price sheet), `rate` and `asset_price` (rate source): staff only.
  Files picked in a form are uploaded right after the record is saved (the record's id comes back from the POST).
- Daily price: `asset_prices` (migration 0031) holds finance's price of one unit of a unit-priced type (coin, gold…), a new row each time,
  with a source note and an optional file; a currency type takes the currency's rate. A price older than today is shown as stale.
- Quantity shares: an asset whose type is priced per unit or by a rate, and that has a quantity, is given by quantity. The leg and the share
  keep `quantity_x100`; free quantity counts every share that holds the asset; the value is quantity × price of the day unless typed.
  `share_bp` is still kept so release, disputes and liquidity work unchanged: it is the quantity's part rounded down, and the last free
  quantity takes all the free bp, so a fully given asset sums to exactly 100 %. At lock time the bp is worked out again from the quantity.
- Real estate stays in percent (or area).

## Why
The price a deal rests on must show where it came from, to staff and, where it is theirs, to the parties. Percent of a coin pile was
wrong-sized (1 of 3 coins is 33.33 %); quantity is what people say.
