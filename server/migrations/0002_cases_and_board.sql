-- Phase 1: parties, projects and assets, catalog, requests, versioned board and tasks.
CREATE TABLE parties (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  kind TEXT NOT NULL CHECK (kind IN ('person', 'company')),
  name TEXT NOT NULL,
  national_id_sealed TEXT,
  national_id_index TEXT,
  phone TEXT,
  bank_account_sealed TEXT,
  city TEXT,
  notes TEXT,
  is_platform INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX parties_org ON parties(org_id);
CREATE UNIQUE INDEX parties_national ON parties(org_id, national_id_index) WHERE national_id_index IS NOT NULL;

CREATE TABLE party_roles (
  party_id INTEGER NOT NULL REFERENCES parties(id),
  role TEXT NOT NULL CHECK (role IN ('builder', 'supplier', 'service_provider', 'landowner', 'investor', 'buyer')),
  PRIMARY KEY (party_id, role)
);

CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  city TEXT,
  address TEXT,
  permit_no TEXT,
  builder_party_id INTEGER NOT NULL REFERENCES parties(id),
  landowner_party_id INTEGER REFERENCES parties(id),
  progress_pct INTEGER NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  supervisor TEXT,
  planned_delivery_day TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX projects_org ON projects(org_id);

CREATE TABLE assets (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  project_id INTEGER REFERENCES projects(id),
  owner_party_id INTEGER NOT NULL REFERENCES parties(id),
  kind TEXT NOT NULL CHECK (kind IN ('unit_under_construction', 'ready_property', 'land', 'participation_share', 'other')),
  title TEXT NOT NULL,
  unique_id TEXT,
  area_m2_x100 INTEGER,
  floor INTEGER,
  base_value_rials INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'free' CHECK (status IN ('free', 'reserved', 'locked', 'transferred')),
  created_at TEXT NOT NULL
);
CREATE INDEX assets_org ON assets(org_id, project_id);
CREATE UNIQUE INDEX assets_unique_id ON assets(org_id, unique_id) WHERE unique_id IS NOT NULL;

CREATE TABLE asset_shares (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  asset_id INTEGER NOT NULL REFERENCES assets(id),
  party_id INTEGER NOT NULL REFERENCES parties(id),
  share_bp INTEGER NOT NULL CHECK (share_bp > 0 AND share_bp <= 10000),
  released_bp INTEGER NOT NULL DEFAULT 0,
  deal_id INTEGER,
  status TEXT NOT NULL DEFAULT 'provisional' CHECK (status IN ('provisional', 'final', 'blocked', 'transferred', 'cancelled')),
  created_at TEXT NOT NULL
);
CREATE INDEX asset_shares_asset ON asset_shares(asset_id, status);

CREATE TABLE offerings (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  supplier_party_id INTEGER NOT NULL REFERENCES parties(id),
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('goods', 'service', 'package')),
  unit TEXT,
  cash_price_rials INTEGER,
  barter_price_rials INTEGER,
  monthly_capacity INTEGER,
  region TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX offerings_org ON offerings(org_id, category);

CREATE TABLE offering_lines (
  id INTEGER PRIMARY KEY,
  offering_id INTEGER NOT NULL REFERENCES offerings(id),
  line_kind TEXT NOT NULL CHECK (line_kind IN ('goods', 'service')),
  title TEXT NOT NULL,
  price_rials INTEGER NOT NULL
);

CREATE TABLE requests (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  party_id INTEGER NOT NULL REFERENCES parties(id),
  direction TEXT NOT NULL CHECK (direction IN ('offer', 'need', 'purchase')),
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  est_value_rials INTEGER,
  region TEXT,
  urgency TEXT NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal', 'soon', 'urgent')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_case', 'closed')),
  case_id INTEGER,
  source TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'portal')),
  created_by INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX requests_org ON requests(org_id, status);

CREATE TABLE board_templates (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  version INTEGER NOT NULL,
  name TEXT NOT NULL,
  definition TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (org_id, key, version)
);
CREATE TRIGGER board_templates_frozen BEFORE UPDATE OF definition ON board_templates BEGIN SELECT RAISE(ABORT, 'a template version never changes; add a new version'); END;

CREATE TABLE cases (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  number TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('barter', 'purchase', 'fractional', 'intermediary')),
  barter_type TEXT,
  title TEXT NOT NULL,
  template_id INTEGER NOT NULL REFERENCES board_templates(id),
  stage_key TEXT NOT NULL,
  stage_entered_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'rejected', 'cancelled')),
  status_reason TEXT,
  on_hold INTEGER NOT NULL DEFAULT 0,
  on_hold_reason TEXT,
  on_hold_until TEXT,
  disputed INTEGER NOT NULL DEFAULT 0,
  owner_user_id INTEGER REFERENCES users(id),
  parent_case_id INTEGER REFERENCES cases(id),
  request_id INTEGER,
  created_at TEXT NOT NULL,
  closed_at TEXT,
  UNIQUE (org_id, number)
);
CREATE INDEX cases_org_stage ON cases(org_id, status, stage_key);

CREATE TABLE case_parties (
  case_id INTEGER NOT NULL REFERENCES cases(id),
  party_id INTEGER NOT NULL REFERENCES parties(id),
  side TEXT NOT NULL CHECK (side IN ('builder', 'supplier', 'buyer', 'investor', 'platform', 'landowner')),
  PRIMARY KEY (case_id, party_id)
);
CREATE INDEX case_parties_party ON case_parties(party_id);

CREATE TABLE case_tasks (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id),
  stage_key TEXT NOT NULL,
  key TEXT NOT NULL,
  title TEXT NOT NULL,
  role TEXT NOT NULL,
  mandatory INTEGER NOT NULL,
  needs_review INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'todo' CHECK (state IN ('todo', 'doing', 'review', 'done', 'blocked', 'skipped')),
  blocked_reason TEXT,
  blocked_until TEXT,
  skip_reason TEXT,
  assignee_user_id INTEGER,
  due_day TEXT,
  doer_user_id INTEGER,
  done_by INTEGER,
  done_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (case_id, stage_key, key)
);
CREATE INDEX case_tasks_state ON case_tasks(case_id, stage_key, state);

CREATE TABLE case_events (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id),
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  actor_user_id INTEGER,
  at TEXT NOT NULL
);
CREATE INDEX case_events_case ON case_events(case_id);
