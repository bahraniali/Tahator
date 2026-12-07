-- Phase 1: parties, projects and assets, catalog, requests, versioned board and tasks.
CREATE TABLE parties (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('person', 'company')),
  name VARCHAR(200) NOT NULL,
  national_id_sealed TEXT NULL,
  national_id_index CHAR(32) NULL UNIQUE,
  phone VARCHAR(30) NULL,
  bank_account_sealed TEXT NULL,
  city VARCHAR(100) NULL,
  notes TEXT NULL,
  is_platform TINYINT(1) NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  KEY parties_name (name)
);

CREATE TABLE party_roles (
  party_id INT UNSIGNED NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('builder', 'supplier', 'service_provider', 'landowner', 'investor', 'buyer')),
  PRIMARY KEY (party_id, role),
  KEY party_roles_role (role),
  FOREIGN KEY (party_id) REFERENCES parties(id)
);

CREATE TABLE projects (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  city VARCHAR(100) NULL,
  address TEXT NULL,
  permit_no VARCHAR(100) NULL,
  builder_party_id INT UNSIGNED NOT NULL,
  landowner_party_id INT UNSIGNED NULL,
  progress_pct INT NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  supervisor VARCHAR(200) NULL,
  planned_delivery_day CHAR(10) NULL,
  created_at VARCHAR(32) NOT NULL,
  FOREIGN KEY (builder_party_id) REFERENCES parties(id),
  FOREIGN KEY (landowner_party_id) REFERENCES parties(id)
);

CREATE TABLE assets (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  project_id INT UNSIGNED NULL,
  owner_party_id INT UNSIGNED NOT NULL,
  kind VARCHAR(30) NOT NULL CHECK (kind IN ('unit_under_construction', 'ready_property', 'land', 'participation_share', 'other')),
  title VARCHAR(200) NOT NULL,
  unique_id VARCHAR(100) NULL UNIQUE,
  area_m2_x100 INT NULL,
  floor INT NULL,
  base_value_rials BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(12) NOT NULL DEFAULT 'free' CHECK (status IN ('free', 'reserved', 'locked', 'transferred')),
  created_at VARCHAR(32) NOT NULL,
  KEY assets_project (project_id),
  FOREIGN KEY (project_id) REFERENCES projects(id),
  FOREIGN KEY (owner_party_id) REFERENCES parties(id)
);

CREATE TABLE asset_shares (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id INT UNSIGNED NOT NULL,
  party_id INT UNSIGNED NOT NULL,
  share_bp INT NOT NULL CHECK (share_bp > 0 AND share_bp <= 10000),
  released_bp INT NOT NULL DEFAULT 0,
  deal_id INT UNSIGNED NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'provisional' CHECK (status IN ('provisional', 'final', 'blocked', 'transferred', 'cancelled')),
  created_at VARCHAR(32) NOT NULL,
  KEY asset_shares_asset (asset_id, status),
  KEY asset_shares_party (party_id),
  KEY asset_shares_deal (deal_id),
  FOREIGN KEY (asset_id) REFERENCES assets(id),
  FOREIGN KEY (party_id) REFERENCES parties(id)
);

CREATE TABLE offerings (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  supplier_party_id INT UNSIGNED NOT NULL,
  category VARCHAR(60) NOT NULL,
  title VARCHAR(200) NOT NULL,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('goods', 'service', 'package')),
  unit VARCHAR(30) NULL,
  cash_price_rials BIGINT NULL,
  barter_price_rials BIGINT NULL,
  monthly_capacity INT NULL,
  region VARCHAR(100) NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at VARCHAR(32) NOT NULL,
  KEY offerings_category (category),
  FOREIGN KEY (supplier_party_id) REFERENCES parties(id)
);

CREATE TABLE offering_lines (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  offering_id INT UNSIGNED NOT NULL,
  line_kind VARCHAR(10) NOT NULL CHECK (line_kind IN ('goods', 'service')),
  title VARCHAR(200) NOT NULL,
  price_rials BIGINT NOT NULL,
  FOREIGN KEY (offering_id) REFERENCES offerings(id)
);

CREATE TABLE requests (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  party_id INT UNSIGNED NOT NULL,
  direction VARCHAR(10) NOT NULL CHECK (direction IN ('offer', 'need', 'purchase')),
  category VARCHAR(60) NOT NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT NULL,
  est_value_rials BIGINT NULL,
  region VARCHAR(100) NULL,
  urgency VARCHAR(10) NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal', 'soon', 'urgent')),
  status VARCHAR(10) NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_case', 'closed')),
  case_id INT UNSIGNED NULL,
  source VARCHAR(10) NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'portal')),
  created_by INT UNSIGNED NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY requests_status (status),
  KEY requests_party (party_id),
  FOREIGN KEY (party_id) REFERENCES parties(id)
);

CREATE TABLE board_templates (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  `key` VARCHAR(40) NOT NULL,
  version INT NOT NULL,
  name VARCHAR(200) NOT NULL,
  definition MEDIUMTEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  UNIQUE KEY board_templates_version (`key`, version)
);
CREATE TRIGGER board_templates_frozen BEFORE UPDATE ON board_templates FOR EACH ROW
  IF NOT (NEW.definition <=> OLD.definition) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'a template version never changes; add a new version'; END IF;

CREATE TABLE cases (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  number VARCHAR(30) NOT NULL UNIQUE,
  kind VARCHAR(15) NOT NULL CHECK (kind IN ('barter', 'purchase', 'fractional', 'intermediary')),
  barter_type VARCHAR(30) NULL,
  title VARCHAR(200) NOT NULL,
  template_id INT UNSIGNED NOT NULL,
  stage_key VARCHAR(40) NOT NULL,
  stage_entered_at VARCHAR(32) NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'rejected', 'cancelled')),
  status_reason TEXT NULL,
  on_hold TINYINT(1) NOT NULL DEFAULT 0,
  on_hold_reason TEXT NULL,
  on_hold_until CHAR(10) NULL,
  disputed TINYINT(1) NOT NULL DEFAULT 0,
  owner_user_id INT UNSIGNED NULL,
  parent_case_id INT UNSIGNED NULL,
  request_id INT UNSIGNED NULL,
  created_at VARCHAR(32) NOT NULL,
  closed_at VARCHAR(32) NULL,
  KEY cases_stage (status, stage_key),
  KEY cases_parent (parent_case_id),
  FOREIGN KEY (template_id) REFERENCES board_templates(id),
  FOREIGN KEY (owner_user_id) REFERENCES users(id),
  FOREIGN KEY (parent_case_id) REFERENCES cases(id)
);

CREATE TABLE case_parties (
  case_id INT UNSIGNED NOT NULL,
  party_id INT UNSIGNED NOT NULL,
  side VARCHAR(12) NOT NULL CHECK (side IN ('builder', 'supplier', 'buyer', 'investor', 'platform', 'landowner')),
  PRIMARY KEY (case_id, party_id),
  KEY case_parties_party (party_id),
  FOREIGN KEY (case_id) REFERENCES cases(id),
  FOREIGN KEY (party_id) REFERENCES parties(id)
);

CREATE TABLE case_tasks (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  case_id INT UNSIGNED NOT NULL,
  stage_key VARCHAR(40) NOT NULL,
  `key` VARCHAR(40) NOT NULL,
  title VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL,
  mandatory TINYINT(1) NOT NULL,
  needs_review TINYINT(1) NOT NULL DEFAULT 0,
  state VARCHAR(10) NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'doing', 'review', 'done', 'blocked', 'skipped')),
  blocked_reason TEXT NULL,
  blocked_until CHAR(10) NULL,
  skip_reason TEXT NULL,
  assignee_user_id INT UNSIGNED NULL,
  due_day CHAR(10) NULL,
  doer_user_id INT UNSIGNED NULL,
  done_by INT UNSIGNED NULL,
  done_at VARCHAR(32) NULL,
  created_at VARCHAR(32) NOT NULL,
  UNIQUE KEY case_tasks_key (case_id, stage_key, `key`),
  KEY case_tasks_state (case_id, stage_key, state),
  FOREIGN KEY (case_id) REFERENCES cases(id)
);

CREATE TABLE case_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  case_id INT UNSIGNED NOT NULL,
  kind VARCHAR(30) NOT NULL,
  text TEXT NOT NULL,
  actor_user_id INT UNSIGNED NULL,
  at VARCHAR(32) NOT NULL,
  KEY case_events_case (case_id),
  FOREIGN KEY (case_id) REFERENCES cases(id)
);
