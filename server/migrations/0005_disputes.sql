-- Phase 4: disputes with an escalation ladder.
CREATE TABLE disputes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  case_id INT UNSIGNED NOT NULL,
  deal_id INT UNSIGNED NOT NULL,
  leg_id INT UNSIGNED NULL,
  obligation_id INT UNSIGNED NULL,
  raised_by_party_id INT UNSIGNED NULL,
  against_party_id INT UNSIGNED NOT NULL,
  kind VARCHAR(40) NOT NULL,
  step INT NOT NULL DEFAULT 1 CHECK (step BETWEEN 1 AND 5),
  step_due_day CHAR(10) NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'closed')),
  outcome VARCHAR(15) NULL CHECK (outcome IN ('settlement', 'compensation', 'replacement', 'termination')),
  fault_party_id INT UNSIGNED NULL,
  summary TEXT NOT NULL,
  suspended_rials BIGINT NOT NULL DEFAULT 0,
  breach_count INT NOT NULL DEFAULT 1,
  created_at VARCHAR(32) NOT NULL,
  resolved_at VARCHAR(32) NULL,
  closed_at VARCHAR(32) NULL,
  KEY disputes_case (case_id, status),
  FOREIGN KEY (case_id) REFERENCES cases(id),
  FOREIGN KEY (deal_id) REFERENCES deals(id),
  FOREIGN KEY (leg_id) REFERENCES deal_legs(id),
  FOREIGN KEY (obligation_id) REFERENCES obligations(id),
  FOREIGN KEY (raised_by_party_id) REFERENCES parties(id),
  FOREIGN KEY (against_party_id) REFERENCES parties(id),
  FOREIGN KEY (fault_party_id) REFERENCES parties(id)
);

CREATE TABLE dispute_events (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dispute_id INT UNSIGNED NOT NULL,
  kind VARCHAR(30) NOT NULL,
  text TEXT NOT NULL,
  actor_user_id INT UNSIGNED NULL,
  at VARCHAR(32) NOT NULL,
  KEY dispute_events_dispute (dispute_id),
  FOREIGN KEY (dispute_id) REFERENCES disputes(id)
);
