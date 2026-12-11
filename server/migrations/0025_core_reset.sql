-- 0.6 (decision 0037, the CEO meeting «بازنگری کل ورک‌فلو»): the work no longer moves through a case with a stage board.
-- It moves through five things: a project, its needs, the suppliers' offers (versioned), an agreement with one supplier,
-- and the obligations of the signed agreement. An agreement is stored as a `cases` row (kind barter or purchase) with its
-- deal, contract and obligations, and follows one short lifecycle (terms, approval, contract, execution, settlement).
--
-- The owner chose «بله، مستقیم ساخت» and a fresh install: everything recorded so far is test data. This file empties the
-- business data once. Users, staff roles, settings, categories, currencies, contract templates and the company stay.
-- The updater takes a backup before any migration runs.

SET FOREIGN_KEY_CHECKS = 0;

TRUNCATE TABLE alerts_sent;
TRUNCATE TABLE monthly_reports_sent;
TRUNCATE TABLE notifications;
TRUNCATE TABLE jobs;
TRUNCATE TABLE idempotency;
TRUNCATE TABLE todo_reminders;
TRUNCATE TABLE todo_checks;
TRUNCATE TABLE todos;
TRUNCATE TABLE dispute_events;
TRUNCATE TABLE disputes;
TRUNCATE TABLE obligation_reviews;
TRUNCATE TABLE obligation_reports;
TRUNCATE TABLE evidence;
TRUNCATE TABLE obligations;
TRUNCATE TABLE position_allocations;
TRUNCATE TABLE positions;
TRUNCATE TABLE liquidity_requests;
TRUNCATE TABLE exposure_limits;
TRUNCATE TABLE postings;
TRUNCATE TABLE journals;
TRUNCATE TABLE guarantees;
TRUNCATE TABLE contract_acceptances;
TRUNCATE TABLE contracts;
TRUNCATE TABLE committee_decisions;
TRUNCATE TABLE valuations;
TRUNCATE TABLE asset_shares;
TRUNCATE TABLE deal_legs;
TRUNCATE TABLE deals;
TRUNCATE TABLE case_events;
TRUNCATE TABLE case_parties;
TRUNCATE TABLE cases;
TRUNCATE TABLE requests;
TRUNCATE TABLE price_list;
TRUNCATE TABLE offering_options;
TRUNCATE TABLE offering_lines;
TRUNCATE TABLE offerings;
TRUNCATE TABLE documents;
TRUNCATE TABLE assets;
TRUNCATE TABLE projects;
TRUNCATE TABLE party_scores;
TRUNCATE TABLE party_contacts;
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE kind = 'party');
DELETE FROM bale_links WHERE user_id IN (SELECT id FROM users WHERE kind = 'party');
DELETE FROM user_roles WHERE user_id IN (SELECT id FROM users WHERE kind = 'party');
DELETE FROM users WHERE kind = 'party';
DELETE FROM party_roles WHERE party_id IN (SELECT id FROM parties WHERE is_platform = 0);
DELETE FROM parties WHERE is_platform = 0;

-- the old request model (need cards inside a case, case experts, stage tasks), the quote-per-card RFQ and the menu proforma go
DROP TABLE case_needs;
DROP TABLE case_experts;
DROP TABLE case_tasks;
DROP TABLE rfq_items;
DROP TABLE rfq_invites;
DROP TABLE quotes;
DROP TABLE rfqs;
DROP TABLE proforma_lines;
DROP TABLE proformas;
DROP TABLE mandates;
DELETE FROM board_templates;

SET FOREIGN_KEY_CHECKS = 1;

-- the type of barter is read from the agreement's terms, never chosen
ALTER TABLE cases DROP COLUMN barter_type, DROP COLUMN request_id;

-- the staff member who looks after a builder or a supplier («مسئول حساب»); a new need goes to them by default
ALTER TABLE parties ADD COLUMN account_owner_user_id INT UNSIGNED NULL,
  ADD CONSTRAINT parties_account_owner FOREIGN KEY (account_owner_user_id) REFERENCES users(id);

-- a need: one item a builder needs; the project and the way of paying may come later
CREATE TABLE needs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  builder_party_id INT UNSIGNED NOT NULL,
  project_id INT UNSIGNED NULL,
  title VARCHAR(200) NOT NULL,
  category_id INT UNSIGNED NULL,
  mode VARCHAR(8) NULL CHECK (mode IS NULL OR mode IN ('barter', 'cash', 'both')),
  quantity VARCHAR(100) NULL,
  est_value_rials BIGINT NULL CHECK (COALESCE(est_value_rials, 0) >= 0 AND COALESCE(est_value_rials, 0) <= 1000000000000000),
  note TEXT NULL,
  owner_user_id INT UNSIGNED NULL,
  status VARCHAR(8) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dropped')),
  status_reason VARCHAR(300) NULL,
  agreement_id INT UNSIGNED NULL,
  request_id INT UNSIGNED NULL,
  created_by INT UNSIGNED NULL,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY needs_builder (builder_party_id, status),
  KEY needs_project (project_id),
  KEY needs_owner (owner_user_id, status),
  KEY needs_agreement (agreement_id),
  FOREIGN KEY (builder_party_id) REFERENCES parties(id),
  FOREIGN KEY (project_id) REFERENCES projects(id),
  FOREIGN KEY (category_id) REFERENCES categories(id),
  FOREIGN KEY (owner_user_id) REFERENCES users(id),
  FOREIGN KEY (agreement_id) REFERENCES cases(id),
  FOREIGN KEY (request_id) REFERENCES requests(id)
);

-- a supplier asked for a price on a need (the supplier sees it on the portal and answers with an offer)
CREATE TABLE offer_requests (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  need_id INT UNSIGNED NOT NULL,
  supplier_party_id INT UNSIGNED NOT NULL,
  sent_by INT UNSIGNED NOT NULL,
  sent_at VARCHAR(32) NOT NULL,
  UNIQUE KEY offer_requests_one (need_id, supplier_party_id),
  KEY offer_requests_supplier (supplier_party_id),
  FOREIGN KEY (need_id) REFERENCES needs(id),
  FOREIGN KEY (supplier_party_id) REFERENCES parties(id),
  FOREIGN KEY (sent_by) REFERENCES users(id)
);

-- an offer is versioned: a change of price, scope, days or mix makes a new version; older ones stay readable
CREATE TABLE offers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  need_id INT UNSIGNED NOT NULL,
  supplier_party_id INT UNSIGNED NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  previous_id INT UNSIGNED NULL,
  state VARCHAR(9) NOT NULL DEFAULT 'current' CHECK (state IN ('current', 'replaced', 'withdrawn')),
  goods_rials BIGINT NOT NULL DEFAULT 0 CHECK (goods_rials >= 0 AND goods_rials <= 1000000000000000),
  services_rials BIGINT NOT NULL DEFAULT 0 CHECK (services_rials >= 0 AND services_rials <= 1000000000000000),
  property_bp INT NOT NULL DEFAULT 0 CHECK (property_bp BETWEEN 0 AND 10000),
  delivery_days INT NOT NULL CHECK (delivery_days BETWEEN 0 AND 3650),
  scope_note TEXT NULL,
  source VARCHAR(10) NOT NULL CHECK (source IN ('portal', 'phone', 'file', 'price_list', 'visit')),
  received_on CHAR(10) NOT NULL,
  document_id INT UNSIGNED NULL,
  change_note VARCHAR(300) NULL,
  fair_check VARCHAR(6) NULL CHECK (fair_check IS NULL OR fair_check IN ('fair', 'high', 'low')),
  fair_note VARCHAR(300) NULL,
  fair_checked_by INT UNSIGNED NULL,
  sent_to_builder_at VARCHAR(32) NULL,
  sent_by INT UNSIGNED NULL,
  builder_response VARCHAR(8) NULL CHECK (builder_response IS NULL OR builder_response IN ('liked', 'declined')),
  builder_note VARCHAR(500) NULL,
  builder_response_by INT UNSIGNED NULL,
  builder_response_at VARCHAR(32) NULL,
  builder_response_via VARCHAR(7) NULL CHECK (builder_response_via IS NULL OR builder_response_via IN ('portal', 'staff')),
  created_by INT UNSIGNED NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY offers_need (need_id, state),
  KEY offers_supplier (supplier_party_id),
  FOREIGN KEY (need_id) REFERENCES needs(id),
  FOREIGN KEY (supplier_party_id) REFERENCES parties(id),
  FOREIGN KEY (previous_id) REFERENCES offers(id),
  FOREIGN KEY (document_id) REFERENCES documents(id),
  FOREIGN KEY (fair_checked_by) REFERENCES users(id),
  FOREIGN KEY (sent_by) REFERENCES users(id),
  FOREIGN KEY (builder_response_by) REFERENCES users(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

-- the offer version each need of an agreement was agreed on
CREATE TABLE agreement_offers (
  agreement_id INT UNSIGNED NOT NULL,
  offer_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (agreement_id, offer_id),
  FOREIGN KEY (agreement_id) REFERENCES cases(id),
  FOREIGN KEY (offer_id) REFERENCES offers(id)
);

-- a real dependency between two agreements, with its reason; when one is cancelled the other is put on hold
-- until its expert decides (owner's default: «متوقف تا تصمیم کارشناس»)
CREATE TABLE agreement_links (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  a_id INT UNSIGNED NOT NULL,
  b_id INT UNSIGNED NOT NULL,
  reason VARCHAR(300) NOT NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  UNIQUE KEY agreement_links_pair (a_id, b_id),
  FOREIGN KEY (a_id) REFERENCES cases(id),
  FOREIGN KEY (b_id) REFERENCES cases(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
ALTER TABLE cases DROP INDEX cases_contract_group, DROP COLUMN contract_group;

-- the brokerage contract («قرارداد کارگزاری») is with a party, builder or supplier (owner: «با هر دو»), not with a case;
-- one live contract per party; the fee is posted when the party's agreement is delivered (owner: «بعد از تحویل»)
CREATE TABLE mandates (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  party_id INT UNSIGNED NOT NULL,
  side VARCHAR(8) NOT NULL CHECK (side IN ('builder', 'supplier')),
  fee_bp INT NOT NULL CHECK (fee_bp BETWEEN 0 AND 2000),
  scope VARCHAR(500) NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed', 'cancelled')),
  owner_user_id INT UNSIGNED NULL,
  due_day CHAR(10) NULL,
  created_by INT UNSIGNED NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  signed_by INT UNSIGNED NULL,
  signed_at VARCHAR(32) NULL,
  signed_on CHAR(10) NULL,
  signed_document_id INT UNSIGNED NULL,
  KEY mandates_party (party_id, status),
  FOREIGN KEY (party_id) REFERENCES parties(id),
  FOREIGN KEY (owner_user_id) REFERENCES users(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (signed_by) REFERENCES users(id),
  FOREIGN KEY (signed_document_id) REFERENCES documents(id)
);

-- the purchase approval below the committee limit (owner: «زیر سقف: مدیر بازرگانی»), recorded like a committee decision
ALTER TABLE committee_decisions ADD COLUMN by_role VARCHAR(10) NOT NULL DEFAULT 'committee' CHECK (by_role IN ('committee', 'commercial', 'automatic'));

-- «خرید نقدی و استعلام» became «نیازها و پیشنهادها» (the RFQ is gone; a need collects offers)
UPDATE roles SET permissions = REPLACE(permissions, '"procurement.write"', '"offers.write"');
