-- Daily prices and shares by quantity (owner 2026-12-15, decision 0047): a coin, gold gram or other unit-priced asset type gets a price of the day
-- typed by finance (a new row, never an edit); a currency asset is priced from the currency rate. A share of such an asset is given by quantity
-- («۳ سکه از ۱۰»): the leg and the share keep the quantity (x100), and share_bp is derived so that the existing release and dispute rules keep working.
CREATE TABLE asset_prices (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  type_id INT UNSIGNED NOT NULL,
  day CHAR(10) NOT NULL,
  price_rials BIGINT NOT NULL CHECK (price_rials > 0 AND price_rials < 1000000000000000),
  note VARCHAR(200) NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY asset_prices_day (type_id, day),
  FOREIGN KEY (type_id) REFERENCES asset_types(id)
);
ALTER TABLE deal_legs
  ADD COLUMN quantity_x100 BIGINT NULL CHECK (quantity_x100 IS NULL OR quantity_x100 > 0) AFTER quantity;
ALTER TABLE asset_shares
  ADD COLUMN quantity_x100 BIGINT NULL CHECK (quantity_x100 IS NULL OR quantity_x100 >= 0) AFTER share_bp;
