-- A unit's parking spaces and storerooms with the price of one of each; the unit's base value includes them.
-- A project's prices per m², per parking space and per storeroom (the wizard's defaults), and its shared spaces («مشاعات»).
ALTER TABLE assets
  ADD COLUMN parking_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN storage_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN parking_price_rials BIGINT NOT NULL DEFAULT 0 CHECK (parking_price_rials >= 0 AND parking_price_rials <= 1000000000000000),
  ADD COLUMN storage_price_rials BIGINT NOT NULL DEFAULT 0 CHECK (storage_price_rials >= 0 AND storage_price_rials <= 1000000000000000);

ALTER TABLE projects
  ADD COLUMN price_m2_rials BIGINT NULL CHECK (COALESCE(price_m2_rials, 0) BETWEEN 0 AND 1000000000000000),
  ADD COLUMN parking_price_rials BIGINT NULL CHECK (COALESCE(parking_price_rials, 0) BETWEEN 0 AND 1000000000000000),
  ADD COLUMN storage_price_rials BIGINT NULL CHECK (COALESCE(storage_price_rials, 0) BETWEEN 0 AND 1000000000000000);

CREATE TABLE project_amenities (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  project_id INT UNSIGNED NOT NULL,
  label VARCHAR(80) NOT NULL,
  UNIQUE KEY project_amenities_label (project_id, label),
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

-- party names folded for search (Arabic ي/ك, half-spaces, digits), filled by the code on every write
ALTER TABLE parties ADD COLUMN name_search VARCHAR(300) NULL, ADD KEY parties_name_search (name_search);
UPDATE parties SET name_search = LOWER(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(name, 'ي', 'ی'), 'ى', 'ی'), 'ك', 'ک'), '‌', ''), ' ', ''));
