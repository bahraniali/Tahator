-- Phase 3: obligations built from legs, evidence, reviews, alert de-duplication.
CREATE TABLE obligations (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  deal_id INTEGER NOT NULL REFERENCES deals(id),
  leg_id INTEGER REFERENCES deal_legs(id),
  obligor_party_id INTEGER NOT NULL REFERENCES parties(id),
  beneficiary_party_id INTEGER NOT NULL REFERENCES parties(id),
  kind TEXT NOT NULL CHECK (kind IN ('deliver_goods', 'perform_service', 'warranty', 'progress', 'payment', 'transfer', 'corrective')),
  title TEXT NOT NULL,
  due_day TEXT NOT NULL,
  value_rials INTEGER NOT NULL DEFAULT 0,
  retention_bp INTEGER NOT NULL DEFAULT 0,
  approver_role TEXT NOT NULL,
  evidence_hint TEXT,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'submitted', 'accepted', 'rejected')),
  paused INTEGER NOT NULL DEFAULT 0,
  accepted_at TEXT,
  accepted_by INTEGER,
  dispute_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX obligations_deal ON obligations(org_id, deal_id);
CREATE INDEX obligations_due ON obligations(org_id, state, due_day);

CREATE TABLE evidence (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  obligation_id INTEGER NOT NULL REFERENCES obligations(id),
  document_id INTEGER REFERENCES documents(id),
  note TEXT,
  taken_at TEXT,
  lat REAL,
  lng REAL,
  submitted_by INTEGER NOT NULL,
  client_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (org_id, client_key)
);
CREATE INDEX evidence_obligation ON evidence(obligation_id);

CREATE TABLE obligation_reviews (
  id INTEGER PRIMARY KEY,
  obligation_id INTEGER NOT NULL REFERENCES obligations(id),
  decision TEXT NOT NULL CHECK (decision IN ('accept', 'reject')),
  note TEXT,
  by_user_id INTEGER NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE alerts_sent (
  obligation_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (obligation_id, kind)
);
