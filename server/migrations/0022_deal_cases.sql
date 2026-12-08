-- 0.4 phase 5 (decision 0034): one request, several deals: each winning supplier's cards go into a deal case of their own;
-- a small deal is approved without the committee, recorded as an automatic decision.

ALTER TABLE case_needs
  ADD COLUMN deal_case_id INT UNSIGNED NULL,
  ADD CONSTRAINT case_needs_deal_case FOREIGN KEY (deal_case_id) REFERENCES cases(id);

ALTER TABLE committee_decisions ADD COLUMN automatic TINYINT(1) NOT NULL DEFAULT 0;
