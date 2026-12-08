-- 0.3 phase 2 (owner 2026-12-08): Settings → «قراردادها» and «فهرست قیمت».
-- A template or clause change is a new version waiting for a second person; drafts use the newest approved version.
-- Finance keeps a dated price list per catalog item with a discount cap; a quote above the cap needs approval.
ALTER TABLE contract_templates
  ADD COLUMN status VARCHAR(10) NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'rejected')),
  ADD COLUMN note VARCHAR(500) NULL,
  ADD COLUMN created_by INT UNSIGNED NULL,
  ADD COLUMN decided_by INT UNSIGNED NULL,
  ADD COLUMN decided_at VARCHAR(32) NULL;

CREATE TABLE contract_clauses (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  `key` VARCHAR(40) NOT NULL,
  version INT NOT NULL,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  params TEXT NOT NULL,
  default_on TINYINT(1) NOT NULL DEFAULT 1,
  sort INT NOT NULL DEFAULT 0,
  status VARCHAR(10) NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'rejected')),
  note VARCHAR(500) NULL,
  created_by INT UNSIGNED NULL,
  decided_by INT UNSIGNED NULL,
  created_at VARCHAR(32) NOT NULL,
  decided_at VARCHAR(32) NULL,
  UNIQUE KEY contract_clauses_version (`key`, version)
);

CREATE TABLE price_list (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  offering_id INT UNSIGNED NOT NULL,
  cash_price_rials BIGINT NULL,
  barter_price_rials BIGINT NULL,
  max_discount_bp INT NOT NULL DEFAULT 0 CHECK (max_discount_bp BETWEEN 0 AND 10000),
  valid_from VARCHAR(10) NOT NULL,
  valid_until VARCHAR(10) NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY price_list_offering (offering_id, valid_from),
  FOREIGN KEY (offering_id) REFERENCES offerings(id)
);
