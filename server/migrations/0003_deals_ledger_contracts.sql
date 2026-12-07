-- Phase 2: qualification scores, deals and legs, valuations, committee, contracts, ledger, guarantees, purchasing.
CREATE TABLE party_scores (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  party_id INTEGER NOT NULL REFERENCES parties(id),
  project_id INTEGER REFERENCES projects(id),
  axes TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  tier TEXT NOT NULL CHECK (tier IN ('A', 'B', 'C', 'D')),
  limit_rials INTEGER NOT NULL,
  penalty INTEGER NOT NULL DEFAULT 0,
  computed_by INTEGER,
  computed_at TEXT NOT NULL,
  valid_until TEXT NOT NULL
);
CREATE INDEX party_scores_party ON party_scores(org_id, party_id, computed_at);

CREATE TABLE deals (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  case_id INTEGER NOT NULL REFERENCES cases(id),
  kind TEXT NOT NULL CHECK (kind IN ('barter', 'purchase', 'buy_share', 'guarantee', 'full_intermediary')),
  valuation_method TEXT NOT NULL DEFAULT 'fixed' CHECK (valuation_method IN ('fixed', 'indexed', 'area')),
  index_name TEXT,
  index_base INTEGER,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'contracted', 'executing', 'delivered', 'settled', 'cancelled')),
  linked_deal_id INTEGER REFERENCES deals(id),
  created_at TEXT NOT NULL
);
CREATE INDEX deals_case ON deals(org_id, case_id);

CREATE TABLE deal_legs (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  deal_id INTEGER NOT NULL REFERENCES deals(id),
  from_party_id INTEGER NOT NULL REFERENCES parties(id),
  to_party_id INTEGER NOT NULL REFERENCES parties(id),
  kind TEXT NOT NULL CHECK (kind IN ('goods', 'service', 'cash', 'asset_share', 'credit')),
  title TEXT NOT NULL,
  offering_id INTEGER REFERENCES offerings(id),
  asset_id INTEGER REFERENCES assets(id),
  share_bp INTEGER,
  quantity INTEGER,
  unit TEXT,
  area_m2_x100 INTEGER,
  value_rials INTEGER NOT NULL CHECK (value_rials >= 0),
  due_day TEXT,
  condition_text TEXT,
  auto_balance INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX deal_legs_deal ON deal_legs(deal_id);

CREATE TABLE valuations (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('asset', 'leg', 'offering')),
  subject_id INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('fixed', 'indexed', 'area')),
  value_rials INTEGER NOT NULL,
  index_name TEXT,
  index_base INTEGER,
  note TEXT,
  appraiser_user_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX valuations_subject ON valuations(org_id, subject_type, subject_id);

CREATE TABLE committee_decisions (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  case_id INTEGER NOT NULL REFERENCES cases(id),
  deal_id INTEGER REFERENCES deals(id),
  decision TEXT NOT NULL CHECK (decision IN ('approve', 'revise', 'reject')),
  conditions TEXT,
  decided_by INTEGER NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE contract_templates (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  version INTEGER NOT NULL,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (org_id, key, version)
);

CREATE TABLE contracts (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  deal_id INTEGER NOT NULL REFERENCES deals(id),
  template_id INTEGER NOT NULL REFERENCES contract_templates(id),
  version INTEGER NOT NULL,
  body TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed', 'registered', 'void')),
  signed_at TEXT,
  signed_by INTEGER,
  registration_code TEXT,
  previous_id INTEGER REFERENCES contracts(id),
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (deal_id, version)
);
CREATE TRIGGER contracts_signed_frozen BEFORE UPDATE OF body, sha256 ON contracts
  WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'a signed contract is never rewritten; make a new version'); END;

CREATE TABLE journals (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  deal_id INTEGER,
  kind TEXT NOT NULL,
  memo TEXT NOT NULL,
  ref TEXT,
  created_by INTEGER,
  at TEXT NOT NULL
);
CREATE INDEX journals_deal ON journals(org_id, deal_id);
CREATE TABLE postings (
  id INTEGER PRIMARY KEY,
  journal_id INTEGER NOT NULL REFERENCES journals(id),
  org_id INTEGER NOT NULL,
  account TEXT NOT NULL,
  amount_rials INTEGER NOT NULL
);
CREATE INDEX postings_account ON postings(org_id, account);
CREATE INDEX postings_journal ON postings(journal_id);
CREATE TRIGGER journals_no_update BEFORE UPDATE ON journals BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER journals_no_delete BEFORE DELETE ON journals BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER postings_no_update BEFORE UPDATE ON postings BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER postings_no_delete BEFORE DELETE ON postings BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;

CREATE TABLE guarantees (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  deal_id INTEGER NOT NULL REFERENCES deals(id),
  party_id INTEGER NOT NULL REFERENCES parties(id),
  kind TEXT NOT NULL CHECK (kind IN ('cheque', 'promissory_note', 'bank_guarantee', 'power_of_attorney', 'platform_guarantee')),
  amount_rials INTEGER NOT NULL,
  due_day TEXT,
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'released', 'seized')),
  created_at TEXT NOT NULL
);

CREATE TABLE rfqs (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  case_id INTEGER NOT NULL REFERENCES cases(id),
  buyer_party_id INTEGER NOT NULL REFERENCES parties(id),
  title TEXT NOT NULL,
  need_by_day TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'awarded', 'cancelled')),
  awarded_quote_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE rfq_items (
  id INTEGER PRIMARY KEY,
  rfq_id INTEGER NOT NULL REFERENCES rfqs(id),
  title TEXT NOT NULL,
  line_kind TEXT NOT NULL CHECK (line_kind IN ('goods', 'service')),
  quantity INTEGER NOT NULL,
  unit TEXT
);
CREATE TABLE rfq_invites (
  rfq_id INTEGER NOT NULL REFERENCES rfqs(id),
  supplier_party_id INTEGER NOT NULL REFERENCES parties(id),
  PRIMARY KEY (rfq_id, supplier_party_id)
);
CREATE TABLE quotes (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  rfq_id INTEGER NOT NULL REFERENCES rfqs(id),
  supplier_party_id INTEGER NOT NULL REFERENCES parties(id),
  goods_rials INTEGER NOT NULL DEFAULT 0,
  services_rials INTEGER NOT NULL DEFAULT 0,
  delivery_days INTEGER NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (rfq_id, supplier_party_id)
);
