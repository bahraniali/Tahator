-- 0.3 phase 4 (meeting 2, «واحدهای پول»; decision 0026): an amount may be in a foreign currency; it keeps the amount in the currency's
-- smallest unit (_minor), the currency and the day's rate, while the ledger stays in rials. Finance enters rates by hand, with history.
-- Menu options (meeting 2 §8): a catalog item's choices (brand, grade, place, time), each changing the price by a percentage.
CREATE TABLE currencies (
  code CHAR(3) NOT NULL PRIMARY KEY,
  name VARCHAR(40) NOT NULL,
  symbol VARCHAR(8) NOT NULL,
  decimals TINYINT NOT NULL DEFAULT 2 CHECK (decimals BETWEEN 0 AND 3),
  active TINYINT(1) NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL
);
INSERT INTO currencies (code, name, symbol, decimals, active, created_at) VALUES
  ('USD', 'دلار آمریکا', '$', 2, 0, '2026-12-08T00:00:00.000Z'),
  ('EUR', 'یورو', '€', 2, 0, '2026-12-08T00:00:00.000Z'),
  ('AED', 'درهم امارات', 'درهم', 2, 0, '2026-12-08T00:00:00.000Z');

CREATE TABLE currency_rates (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code CHAR(3) NOT NULL,
  rate_rials BIGINT NOT NULL CHECK (rate_rials > 0),
  day CHAR(10) NOT NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY currency_rates_day (code, day),
  FOREIGN KEY (code) REFERENCES currencies(code)
);

ALTER TABLE deal_legs
  ADD COLUMN currency CHAR(3) NULL,
  ADD COLUMN amount_minor BIGINT NULL,
  ADD COLUMN rate_rials BIGINT NULL,
  ADD COLUMN settle_rate_rials BIGINT NULL;

ALTER TABLE price_list
  ADD COLUMN currency CHAR(3) NULL,
  ADD COLUMN cash_price_minor BIGINT NULL,
  ADD COLUMN barter_price_minor BIGINT NULL;

CREATE TABLE offering_options (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  offering_id INT UNSIGNED NOT NULL,
  group_name VARCHAR(40) NOT NULL,
  label VARCHAR(80) NOT NULL,
  delta_bp INT NOT NULL DEFAULT 0 CHECK (delta_bp BETWEEN -5000 AND 10000),
  sort INT NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at VARCHAR(32) NOT NULL,
  KEY offering_options_offering (offering_id),
  FOREIGN KEY (offering_id) REFERENCES offerings(id)
);

ALTER TABLE proforma_lines
  ADD COLUMN options VARCHAR(500) NULL,
  ADD COLUMN option_ids VARCHAR(100) NULL,
  ADD COLUMN currency CHAR(3) NULL,
  ADD COLUMN amount_minor BIGINT NULL;
