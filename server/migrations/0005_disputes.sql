-- Phase 4: disputes with an escalation ladder.
CREATE TABLE disputes (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL,
  case_id INTEGER NOT NULL REFERENCES cases(id),
  deal_id INTEGER NOT NULL REFERENCES deals(id),
  leg_id INTEGER REFERENCES deal_legs(id),
  obligation_id INTEGER REFERENCES obligations(id),
  raised_by_party_id INTEGER REFERENCES parties(id),
  against_party_id INTEGER NOT NULL REFERENCES parties(id),
  kind TEXT NOT NULL,
  step INTEGER NOT NULL DEFAULT 1 CHECK (step BETWEEN 1 AND 5),
  step_due_day TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'closed')),
  outcome TEXT CHECK (outcome IN ('settlement', 'compensation', 'replacement', 'termination')),
  fault_party_id INTEGER REFERENCES parties(id),
  summary TEXT NOT NULL,
  suspended_rials INTEGER NOT NULL DEFAULT 0,
  breach_count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  closed_at TEXT
);
CREATE INDEX disputes_case ON disputes(org_id, case_id, status);

CREATE TABLE dispute_events (
  id INTEGER PRIMARY KEY,
  dispute_id INTEGER NOT NULL REFERENCES disputes(id),
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  actor_user_id INTEGER,
  at TEXT NOT NULL
);
CREATE INDEX dispute_events_dispute ON dispute_events(dispute_id);
