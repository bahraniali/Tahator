-- Phase 6: liquidity requests, intermediary positions with investor allocations, exposure limits.
CREATE TABLE liquidity_requests (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  party_id INT UNSIGNED NOT NULL,
  asset_share_id INT UNSIGNED NOT NULL,
  expected_rials BIGINT NOT NULL,
  method VARCHAR(15) NOT NULL CHECK (method IN ('buyback', 'transfer', 'intermediary')),
  status VARCHAR(10) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'offered', 'done', 'cancelled')),
  offer_rials BIGINT NULL,
  discount_bp INT NULL,
  buyer_party_id INT UNSIGNED NULL,
  builder_consent_at VARCHAR(32) NULL,
  created_at VARCHAR(32) NOT NULL,
  done_at VARCHAR(32) NULL,
  KEY liquidity_status (status),
  KEY liquidity_share (asset_share_id),
  FOREIGN KEY (party_id) REFERENCES parties(id),
  FOREIGN KEY (asset_share_id) REFERENCES asset_shares(id),
  FOREIGN KEY (buyer_party_id) REFERENCES parties(id)
);

CREATE TABLE exposure_limits (
  scope VARCHAR(10) NOT NULL CHECK (scope IN ('total', 'builder', 'project', 'supplier')),
  ref_id INT UNSIGNED NOT NULL DEFAULT 0,
  limit_rials BIGINT NOT NULL,
  PRIMARY KEY (scope, ref_id)
);

CREATE TABLE positions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  deal_id INT UNSIGNED NULL,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('buy_share', 'guarantee', 'full_intermediary')),
  builder_party_id INT UNSIGNED NOT NULL,
  project_id INT UNSIGNED NULL,
  supplier_party_id INT UNSIGNED NULL,
  asset_share_id INT UNSIGNED NULL,
  exposure_rials BIGINT NOT NULL,
  fee_rials BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'defaulted')),
  created_at VARCHAR(32) NOT NULL,
  closed_at VARCHAR(32) NULL,
  KEY positions_status (status),
  KEY positions_deal (deal_id),
  FOREIGN KEY (deal_id) REFERENCES deals(id),
  FOREIGN KEY (builder_party_id) REFERENCES parties(id),
  FOREIGN KEY (project_id) REFERENCES projects(id),
  FOREIGN KEY (supplier_party_id) REFERENCES parties(id),
  FOREIGN KEY (asset_share_id) REFERENCES asset_shares(id)
);

CREATE TABLE position_allocations (
  position_id INT UNSIGNED NOT NULL,
  investor_party_id INT UNSIGNED NOT NULL,
  amount_rials BIGINT NOT NULL,
  PRIMARY KEY (position_id, investor_party_id),
  FOREIGN KEY (position_id) REFERENCES positions(id),
  FOREIGN KEY (investor_party_id) REFERENCES parties(id)
);
