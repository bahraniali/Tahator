-- Phase 2: qualification scores, deals and legs, valuations, committee, contracts, ledger, guarantees, purchasing.
CREATE TABLE party_scores (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  party_id INT UNSIGNED NOT NULL,
  project_id INT UNSIGNED NULL,
  axes TEXT NOT NULL,
  score INT NOT NULL CHECK (score BETWEEN 0 AND 100),
  tier CHAR(1) NOT NULL CHECK (tier IN ('A', 'B', 'C', 'D')),
  limit_rials BIGINT NOT NULL,
  penalty INT NOT NULL DEFAULT 0,
  computed_by INT UNSIGNED NULL,
  computed_at VARCHAR(32) NOT NULL,
  valid_until CHAR(10) NOT NULL,
  KEY party_scores_party (party_id, computed_at),
  FOREIGN KEY (party_id) REFERENCES parties(id),
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE TABLE deals (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  case_id INT UNSIGNED NOT NULL,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('barter', 'purchase', 'buy_share', 'guarantee', 'full_intermediary')),
  valuation_method VARCHAR(10) NOT NULL DEFAULT 'fixed' CHECK (valuation_method IN ('fixed', 'indexed', 'area')),
  index_name VARCHAR(60) NULL,
  index_base BIGINT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'contracted', 'executing', 'delivered', 'settled', 'cancelled')),
  linked_deal_id INT UNSIGNED NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY deals_case (case_id),
  FOREIGN KEY (case_id) REFERENCES cases(id),
  FOREIGN KEY (linked_deal_id) REFERENCES deals(id)
);

CREATE TABLE deal_legs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  deal_id INT UNSIGNED NOT NULL,
  from_party_id INT UNSIGNED NOT NULL,
  to_party_id INT UNSIGNED NOT NULL,
  kind VARCHAR(12) NOT NULL CHECK (kind IN ('goods', 'service', 'cash', 'asset_share', 'credit')),
  title VARCHAR(255) NOT NULL,
  offering_id INT UNSIGNED NULL,
  asset_id INT UNSIGNED NULL,
  share_bp INT NULL,
  quantity INT NULL,
  unit VARCHAR(30) NULL,
  area_m2_x100 INT NULL,
  value_rials BIGINT NOT NULL CHECK (value_rials >= 0),
  due_day CHAR(10) NULL,
  condition_text TEXT NULL,
  auto_balance TINYINT(1) NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  KEY deal_legs_deal (deal_id),
  FOREIGN KEY (deal_id) REFERENCES deals(id),
  FOREIGN KEY (from_party_id) REFERENCES parties(id),
  FOREIGN KEY (to_party_id) REFERENCES parties(id),
  FOREIGN KEY (offering_id) REFERENCES offerings(id),
  FOREIGN KEY (asset_id) REFERENCES assets(id)
);

CREATE TABLE valuations (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  subject_type VARCHAR(10) NOT NULL CHECK (subject_type IN ('asset', 'leg', 'offering')),
  subject_id INT UNSIGNED NOT NULL,
  method VARCHAR(10) NOT NULL CHECK (method IN ('fixed', 'indexed', 'area')),
  value_rials BIGINT NOT NULL,
  index_name VARCHAR(60) NULL,
  index_base BIGINT NULL,
  note TEXT NULL,
  appraiser_user_id INT UNSIGNED NOT NULL,
  day CHAR(10) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY valuations_subject (subject_type, subject_id)
);

CREATE TABLE committee_decisions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  case_id INT UNSIGNED NOT NULL,
  deal_id INT UNSIGNED NULL,
  decision VARCHAR(10) NOT NULL CHECK (decision IN ('approve', 'revise', 'reject')),
  conditions TEXT NULL,
  decided_by INT UNSIGNED NOT NULL,
  at VARCHAR(32) NOT NULL,
  KEY committee_case (case_id),
  FOREIGN KEY (case_id) REFERENCES cases(id),
  FOREIGN KEY (deal_id) REFERENCES deals(id)
);

CREATE TABLE contract_templates (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  `key` VARCHAR(40) NOT NULL,
  version INT NOT NULL,
  name VARCHAR(200) NOT NULL,
  body MEDIUMTEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  UNIQUE KEY contract_templates_version (`key`, version)
);

CREATE TABLE contracts (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  deal_id INT UNSIGNED NOT NULL,
  template_id INT UNSIGNED NOT NULL,
  version INT NOT NULL,
  body MEDIUMTEXT NOT NULL,
  sha256 CHAR(64) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed', 'registered', 'void')),
  signed_at VARCHAR(32) NULL,
  signed_by INT UNSIGNED NULL,
  registration_code VARCHAR(100) NULL,
  previous_id INT UNSIGNED NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  UNIQUE KEY contracts_version (deal_id, version),
  FOREIGN KEY (deal_id) REFERENCES deals(id),
  FOREIGN KEY (template_id) REFERENCES contract_templates(id),
  FOREIGN KEY (previous_id) REFERENCES contracts(id)
);
CREATE TRIGGER contracts_signed_frozen BEFORE UPDATE ON contracts FOR EACH ROW
  IF OLD.status <> 'draft' AND (NOT (NEW.body <=> OLD.body) OR NOT (NEW.sha256 <=> OLD.sha256)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'a signed contract is never rewritten; make a new version';
  END IF;

CREATE TABLE journals (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  deal_id INT UNSIGNED NULL,
  kind VARCHAR(40) NOT NULL,
  memo VARCHAR(500) NOT NULL,
  ref VARCHAR(190) NULL UNIQUE,
  created_by INT UNSIGNED NULL,
  at VARCHAR(32) NOT NULL,
  KEY journals_deal (deal_id)
);
CREATE TABLE postings (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  journal_id INT UNSIGNED NOT NULL,
  account VARCHAR(40) NOT NULL,
  amount_rials BIGINT NOT NULL,
  KEY postings_account (account),
  KEY postings_journal (journal_id),
  FOREIGN KEY (journal_id) REFERENCES journals(id)
);
CREATE TRIGGER journals_no_update BEFORE UPDATE ON journals FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger is append-only';
CREATE TRIGGER journals_no_delete BEFORE DELETE ON journals FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger is append-only';
CREATE TRIGGER postings_no_update BEFORE UPDATE ON postings FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger is append-only';
CREATE TRIGGER postings_no_delete BEFORE DELETE ON postings FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ledger is append-only';

CREATE TABLE guarantees (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  deal_id INT UNSIGNED NOT NULL,
  party_id INT UNSIGNED NOT NULL,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('cheque', 'promissory_note', 'bank_guarantee', 'power_of_attorney', 'platform_guarantee')),
  amount_rials BIGINT NOT NULL,
  due_day CHAR(10) NULL,
  reference VARCHAR(200) NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'released', 'seized')),
  created_at VARCHAR(32) NOT NULL,
  KEY guarantees_deal (deal_id),
  FOREIGN KEY (deal_id) REFERENCES deals(id),
  FOREIGN KEY (party_id) REFERENCES parties(id)
);

CREATE TABLE rfqs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  case_id INT UNSIGNED NOT NULL,
  buyer_party_id INT UNSIGNED NOT NULL,
  title VARCHAR(255) NOT NULL,
  need_by_day CHAR(10) NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'awarded', 'cancelled')),
  awarded_quote_id INT UNSIGNED NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY rfqs_case (case_id),
  FOREIGN KEY (case_id) REFERENCES cases(id),
  FOREIGN KEY (buyer_party_id) REFERENCES parties(id)
);
CREATE TABLE rfq_items (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rfq_id INT UNSIGNED NOT NULL,
  title VARCHAR(255) NOT NULL,
  line_kind VARCHAR(10) NOT NULL CHECK (line_kind IN ('goods', 'service')),
  quantity INT NOT NULL,
  unit VARCHAR(30) NULL,
  FOREIGN KEY (rfq_id) REFERENCES rfqs(id)
);
CREATE TABLE rfq_invites (
  rfq_id INT UNSIGNED NOT NULL,
  supplier_party_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (rfq_id, supplier_party_id),
  KEY rfq_invites_supplier (supplier_party_id),
  FOREIGN KEY (rfq_id) REFERENCES rfqs(id),
  FOREIGN KEY (supplier_party_id) REFERENCES parties(id)
);
CREATE TABLE quotes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rfq_id INT UNSIGNED NOT NULL,
  supplier_party_id INT UNSIGNED NOT NULL,
  goods_rials BIGINT NOT NULL DEFAULT 0,
  services_rials BIGINT NOT NULL DEFAULT 0,
  delivery_days INT NOT NULL,
  notes TEXT NULL,
  created_at VARCHAR(32) NOT NULL,
  UNIQUE KEY quotes_supplier (rfq_id, supplier_party_id),
  FOREIGN KEY (rfq_id) REFERENCES rfqs(id),
  FOREIGN KEY (supplier_party_id) REFERENCES parties(id)
);
