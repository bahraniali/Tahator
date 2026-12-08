-- 0.4 phase 1 (decision 0030): the case starts as a «درخواست» of one builder for one project, with need cards
-- (one per item, barter, cash or both) and one or more chosen case experts; the board shows four phases.
--
-- The owner decided on 2026-12-08 that everything recorded so far is test data and need not be kept (until the
-- go-live day). This file empties the business data once: cases, deals, contracts, ledger, parties (except the
-- company's own), projects, catalog, files' records, free tasks and notices. Users, roles, settings, categories,
-- currencies, contract templates and board templates stay. The updater takes a backup before any migration runs.
-- TRUNCATE does not fire the append-only triggers on the ledger; the audit log is kept as it is.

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
TRUNCATE TABLE proforma_lines;
TRUNCATE TABLE proformas;
TRUNCATE TABLE quotes;
TRUNCATE TABLE rfq_invites;
TRUNCATE TABLE rfq_items;
TRUNCATE TABLE rfqs;
TRUNCATE TABLE case_events;
TRUNCATE TABLE case_tasks;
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
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE kind = 'party');
DELETE FROM bale_links WHERE user_id IN (SELECT id FROM users WHERE kind = 'party');
DELETE FROM user_roles WHERE user_id IN (SELECT id FROM users WHERE kind = 'party');
DELETE FROM users WHERE kind = 'party';
DELETE FROM party_roles WHERE party_id IN (SELECT id FROM parties WHERE is_platform = 0);
DELETE FROM parties WHERE is_platform = 0;

SET FOREIGN_KEY_CHECKS = 1;

-- the project a request is about (a purchase or a child case may have none)
ALTER TABLE cases ADD COLUMN project_id INT UNSIGNED NULL AFTER request_id,
  ADD CONSTRAINT cases_project FOREIGN KEY (project_id) REFERENCES projects(id);

-- the note written when a stage task is finished by hand («با یادداشت»)
ALTER TABLE case_tasks ADD COLUMN note TEXT NULL AFTER skip_reason;

-- one or more case experts («کارشناس پرونده»), chosen by name from the staff
CREATE TABLE case_experts (
  case_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  added_by INT UNSIGNED NULL,
  added_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (case_id, user_id),
  KEY case_experts_user (user_id),
  FOREIGN KEY (case_id) REFERENCES cases(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- need cards: what the builder needs, item by item, and how it would be paid for
CREATE TABLE case_needs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  case_id INT UNSIGNED NOT NULL,
  title VARCHAR(200) NOT NULL,
  category_id INT UNSIGNED NULL,
  mode VARCHAR(8) NOT NULL CHECK (mode IN ('barter', 'cash', 'both')),
  against VARCHAR(12) NULL CHECK (against IS NULL OR against IN ('own_property', 'other_asset')),
  quantity VARCHAR(100) NULL,
  est_value_rials BIGINT NULL CHECK (COALESCE(est_value_rials, 0) BETWEEN 0 AND 1000000000000000),
  note TEXT NULL,
  status VARCHAR(8) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dropped')),
  status_reason VARCHAR(300) NULL,
  created_by INT UNSIGNED NULL,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY case_needs_case (case_id, status),
  FOREIGN KEY (case_id) REFERENCES cases(id),
  FOREIGN KEY (category_id) REFERENCES categories(id)
);
