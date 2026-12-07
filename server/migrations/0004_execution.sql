-- Phase 3: obligations built from legs, evidence, reviews, alert de-duplication.
CREATE TABLE obligations (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  deal_id INT UNSIGNED NOT NULL,
  leg_id INT UNSIGNED NULL,
  obligor_party_id INT UNSIGNED NOT NULL,
  beneficiary_party_id INT UNSIGNED NOT NULL,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('deliver_goods', 'perform_service', 'warranty', 'progress', 'payment', 'transfer', 'corrective')),
  title VARCHAR(255) NOT NULL,
  due_day CHAR(10) NOT NULL,
  value_rials BIGINT NOT NULL DEFAULT 0,
  retention_bp INT NOT NULL DEFAULT 0,
  approver_role VARCHAR(20) NOT NULL,
  evidence_hint TEXT NULL,
  state VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'submitted', 'accepted', 'rejected')),
  paused TINYINT(1) NOT NULL DEFAULT 0,
  accepted_at VARCHAR(32) NULL,
  accepted_by INT UNSIGNED NULL,
  dispute_id INT UNSIGNED NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY obligations_deal (deal_id),
  KEY obligations_due (state, due_day),
  KEY obligations_obligor (obligor_party_id),
  FOREIGN KEY (deal_id) REFERENCES deals(id),
  FOREIGN KEY (leg_id) REFERENCES deal_legs(id),
  FOREIGN KEY (obligor_party_id) REFERENCES parties(id),
  FOREIGN KEY (beneficiary_party_id) REFERENCES parties(id)
);

CREATE TABLE evidence (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  obligation_id INT UNSIGNED NOT NULL,
  document_id INT UNSIGNED NULL,
  note TEXT NULL,
  taken_at VARCHAR(32) NULL,
  lat DOUBLE NULL,
  lng DOUBLE NULL,
  submitted_by INT UNSIGNED NOT NULL,
  client_key VARCHAR(64) NOT NULL UNIQUE,
  created_at VARCHAR(32) NOT NULL,
  KEY evidence_obligation (obligation_id),
  FOREIGN KEY (obligation_id) REFERENCES obligations(id),
  FOREIGN KEY (document_id) REFERENCES documents(id)
);

CREATE TABLE obligation_reviews (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  obligation_id INT UNSIGNED NOT NULL,
  decision VARCHAR(10) NOT NULL CHECK (decision IN ('accept', 'reject')),
  note TEXT NULL,
  by_user_id INT UNSIGNED NOT NULL,
  at VARCHAR(32) NOT NULL,
  KEY obligation_reviews_obligation (obligation_id),
  FOREIGN KEY (obligation_id) REFERENCES obligations(id)
);

CREATE TABLE alerts_sent (
  obligation_id INT UNSIGNED NOT NULL,
  kind VARCHAR(20) NOT NULL,
  at VARCHAR(32) NOT NULL,
  PRIMARY KEY (obligation_id, kind)
);
