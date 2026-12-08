-- 0.3 phase 6 (decision 0028): two-sided monitoring — the receiver confirms «دریافت شد», either side reports progress,
-- and a monthly report notice is sent once per case and month.

ALTER TABLE obligations
  ADD COLUMN received_at VARCHAR(32) NULL,
  ADD COLUMN received_by INT UNSIGNED NULL;

CREATE TABLE obligation_reports (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  obligation_id INT UNSIGNED NOT NULL,
  party_id INT UNSIGNED NULL,
  user_id INT UNSIGNED NOT NULL,
  pct TINYINT UNSIGNED NOT NULL CHECK (pct <= 100),
  note TEXT NULL,
  at VARCHAR(32) NOT NULL,
  KEY obligation_reports_ob (obligation_id),
  FOREIGN KEY (obligation_id) REFERENCES obligations(id)
);

CREATE TABLE monthly_reports_sent (
  case_id INT UNSIGNED NOT NULL,
  month CHAR(7) NOT NULL,
  at VARCHAR(32) NOT NULL,
  PRIMARY KEY (case_id, month)
);
