-- 0.4 phase 4 (decision 0033): the builder's brokerage contract with the company, a property valuation that expires, the referrer's commission.

-- «قرارداد کارگزاری»: the builder gives the company the job of finding suppliers for a request, for a fee; signed on paper, recorded by a second person
CREATE TABLE mandates (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  case_id INT UNSIGNED NOT NULL,
  party_id INT UNSIGNED NOT NULL,
  fee_bp INT NOT NULL CHECK (fee_bp BETWEEN 0 AND 2000),
  scope VARCHAR(500) NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed', 'cancelled')),
  created_by INT UNSIGNED NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  signed_by INT UNSIGNED NULL,
  signed_at VARCHAR(32) NULL,
  UNIQUE KEY mandates_case (case_id),
  FOREIGN KEY (case_id) REFERENCES cases(id),
  FOREIGN KEY (party_id) REFERENCES parties(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (signed_by) REFERENCES users(id)
);

-- a valuation of a property or a whole project by an appraiser, valid until a day
ALTER TABLE valuations
  MODIFY subject_type VARCHAR(10) NOT NULL CHECK (subject_type IN ('asset', 'leg', 'offering', 'project')),
  ADD COLUMN valid_until CHAR(10) NULL AFTER day;
