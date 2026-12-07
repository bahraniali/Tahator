-- Phase 6: liquidity requests, intermediary positions with investor allocations, exposure limits.
CREATE TABLE liquidity_requests (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  party_id INTEGER NOT NULL REFERENCES parties(id),
  asset_share_id INTEGER NOT NULL REFERENCES asset_shares(id),
  expected_rials INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('buyback', 'transfer', 'intermediary')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'offered', 'done', 'cancelled')),
  offer_rials INTEGER,
  discount_bp INTEGER,
  buyer_party_id INTEGER REFERENCES parties(id),
  builder_consent_at TEXT,
  created_at TEXT NOT NULL,
  done_at TEXT
);
CREATE INDEX liquidity_org ON liquidity_requests(org_id, status);

CREATE TABLE exposure_limits (
  org_id INTEGER NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('total', 'builder', 'project', 'supplier')),
  ref_id INTEGER NOT NULL DEFAULT 0,
  limit_rials INTEGER NOT NULL,
  PRIMARY KEY (org_id, scope, ref_id)
);

CREATE TABLE positions (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  deal_id INTEGER REFERENCES deals(id),
  kind TEXT NOT NULL CHECK (kind IN ('buy_share', 'guarantee', 'full_intermediary')),
  builder_party_id INTEGER NOT NULL REFERENCES parties(id),
  project_id INTEGER REFERENCES projects(id),
  supplier_party_id INTEGER REFERENCES parties(id),
  asset_share_id INTEGER REFERENCES asset_shares(id),
  exposure_rials INTEGER NOT NULL,
  fee_rials INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'defaulted')),
  created_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX positions_org ON positions(org_id, status);

CREATE TABLE position_allocations (
  position_id INTEGER NOT NULL REFERENCES positions(id),
  investor_party_id INTEGER NOT NULL REFERENCES parties(id),
  amount_rials INTEGER NOT NULL,
  PRIMARY KEY (position_id, investor_party_id)
);
