-- 0.4 phase 3 (decision 0032): a request for quotes per need card, in barter and in cash; a technical offer beside the price; the price reviewed by finance.

ALTER TABLE rfqs
  ADD COLUMN need_id INT UNSIGNED NULL AFTER case_id,
  ADD COLUMN mode VARCHAR(6) NOT NULL DEFAULT 'cash' CHECK (mode IN ('cash', 'barter', 'both')) AFTER need_id,
  ADD CONSTRAINT rfqs_need FOREIGN KEY (need_id) REFERENCES case_needs(id);

ALTER TABLE quotes
  ADD COLUMN tech_note TEXT NULL AFTER notes,
  ADD COLUMN accepts_barter TINYINT(1) NOT NULL DEFAULT 0 AFTER tech_note,
  ADD COLUMN price_review VARCHAR(6) NULL CHECK (price_review IS NULL OR price_review IN ('fair', 'high', 'low')) AFTER accepts_barter,
  ADD COLUMN price_review_note VARCHAR(300) NULL AFTER price_review,
  ADD COLUMN price_reviewed_by INT UNSIGNED NULL AFTER price_review_note,
  ADD CONSTRAINT quotes_reviewer FOREIGN KEY (price_reviewed_by) REFERENCES users(id);

-- the quote that won a need card
ALTER TABLE case_needs
  ADD COLUMN awarded_quote_id INT UNSIGNED NULL,
  ADD CONSTRAINT case_needs_quote FOREIGN KEY (awarded_quote_id) REFERENCES quotes(id);
