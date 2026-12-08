-- 0.3 phase 6 (decision 0028): the contract builder's choices kept with each version, legal review for a special clause,
-- a public verification code, and amendments that both sides accept.

ALTER TABLE contracts
  ADD COLUMN choices TEXT NULL,
  ADD COLUMN needs_legal TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN legal_by INT UNSIGNED NULL,
  ADD COLUMN legal_at VARCHAR(32) NULL,
  ADD COLUMN verify_code CHAR(12) NULL,
  ADD COLUMN amend_reason TEXT NULL,
  ADD UNIQUE KEY contracts_verify (verify_code);

CREATE TABLE contract_acceptances (
  contract_id INT UNSIGNED NOT NULL,
  party_id INT UNSIGNED NOT NULL,
  decision VARCHAR(8) NOT NULL CHECK (decision IN ('accept', 'reject')),
  reason TEXT NULL,
  user_id INT UNSIGNED NOT NULL,
  at VARCHAR(32) NOT NULL,
  PRIMARY KEY (contract_id, party_id),
  FOREIGN KEY (contract_id) REFERENCES contracts(id),
  FOREIGN KEY (party_id) REFERENCES parties(id)
);
