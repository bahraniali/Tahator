-- 0.3 phase 2 (owner 2026-12-08, meeting 2 §8–9): the quote («پیش‌فاکتور») built like ordering from a menu.
-- Lines take finance's price of the day; a discount above the item's cap waits for prices.write approval by someone else;
-- the party only accepts or rejects a sent quote; an accepted quote becomes the case's deal legs with one tap.
CREATE TABLE proformas (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  case_id INT UNSIGNED NOT NULL,
  party_id INT UNSIGNED NOT NULL,
  pricing VARCHAR(10) NOT NULL DEFAULT 'barter' CHECK (pricing IN ('cash', 'barter')),
  status VARCHAR(16) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'needs_approval', 'sent', 'accepted', 'rejected', 'withdrawn', 'converted')),
  valid_until VARCHAR(10) NULL,
  note VARCHAR(500) NULL,
  body MEDIUMTEXT NULL,
  sha256 CHAR(64) NULL,
  give_rials BIGINT NOT NULL DEFAULT 0,
  take_rials BIGINT NOT NULL DEFAULT 0,
  discount_approved_by INT UNSIGNED NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  sent_at VARCHAR(32) NULL,
  decided_at VARCHAR(32) NULL,
  decided_by INT UNSIGNED NULL,
  reject_reason VARCHAR(500) NULL,
  KEY proformas_case (case_id),
  KEY proformas_party (party_id, status),
  FOREIGN KEY (case_id) REFERENCES cases(id),
  FOREIGN KEY (party_id) REFERENCES parties(id)
);

CREATE TABLE proforma_lines (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  quote_id INT UNSIGNED NOT NULL,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('offering', 'asset', 'cash')),
  side VARCHAR(4) NOT NULL CHECK (side IN ('give', 'take')),
  offering_id INT UNSIGNED NULL,
  asset_id INT UNSIGNED NULL,
  share_bp INT NULL,
  title VARCHAR(300) NOT NULL,
  unit VARCHAR(30) NULL,
  qty_x100 INT NOT NULL DEFAULT 100,
  list_price_rials BIGINT NOT NULL,
  discount_bp INT NOT NULL DEFAULT 0 CHECK (discount_bp BETWEEN 0 AND 10000),
  max_discount_bp INT NOT NULL DEFAULT 0,
  price_id INT UNSIGNED NULL,
  total_rials BIGINT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY proforma_lines_quote (quote_id),
  FOREIGN KEY (quote_id) REFERENCES proformas(id),
  FOREIGN KEY (offering_id) REFERENCES offerings(id),
  FOREIGN KEY (asset_id) REFERENCES assets(id)
);
