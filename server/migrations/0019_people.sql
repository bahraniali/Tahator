-- 0.4 phase 2 (decision 0031): what the company needs to know about builders, projects, suppliers and referrers.

-- the referrer («معرف»): a real-estate agent or anyone who introduces a builder, for a commission
ALTER TABLE party_roles MODIFY role VARCHAR(20) NOT NULL CHECK (role IN ('builder', 'supplier', 'service_provider', 'landowner', 'investor', 'buyer', 'referrer'));

ALTER TABLE parties
  ADD COLUMN address VARCHAR(300) NULL AFTER city,
  ADD COLUMN manager_name VARCHAR(120) NULL AFTER address,
  ADD COLUMN manager_phone VARCHAR(30) NULL AFTER manager_name,
  ADD COLUMN activity VARCHAR(300) NULL AFTER manager_phone,
  ADD COLUMN referrer_party_id INT UNSIGNED NULL AFTER activity,
  ADD COLUMN commission_bp INT NULL CHECK (commission_bp IS NULL OR commission_bp BETWEEN 0 AND 10000) AFTER referrer_party_id,
  ADD CONSTRAINT parties_referrer FOREIGN KEY (referrer_party_id) REFERENCES parties(id);

-- people at a builder or supplier the staff talk to
CREATE TABLE party_contacts (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  party_id INT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  job VARCHAR(120) NULL,
  phone VARCHAR(30) NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY party_contacts_party (party_id),
  FOREIGN KEY (party_id) REFERENCES parties(id)
);

-- a project's facts as the builder tells them
ALTER TABLE projects
  ADD COLUMN usage_kind VARCHAR(12) NULL CHECK (usage_kind IS NULL OR usage_kind IN ('residential', 'commercial', 'office', 'mixed')),
  ADD COLUMN construction_stage VARCHAR(12) NULL CHECK (construction_stage IS NULL OR construction_stage IN ('permit', 'excavation', 'foundation', 'skeleton', 'roof', 'finishing', 'done')),
  ADD COLUMN total_area_m2_x100 INT UNSIGNED NULL,
  ADD COLUMN unit_count INT UNSIGNED NULL,
  ADD COLUMN unit_area_m2_x100 INT UNSIGNED NULL,
  ADD COLUMN unit_value_rials BIGINT NULL CHECK (COALESCE(unit_value_rials, 0) BETWEEN 0 AND 1000000000000000),
  ADD COLUMN tradable_note VARCHAR(300) NULL;

-- a unit the builder does not want to trade
ALTER TABLE assets ADD COLUMN tradable TINYINT(1) NOT NULL DEFAULT 1;

-- a score is given for one role (a builder and a supplier are judged on different things)
ALTER TABLE party_scores ADD COLUMN role VARCHAR(12) NULL CHECK (role IS NULL OR role IN ('builder', 'supplier'));
