-- The party dashboard meeting (owner 2026-12-15, decision 0048).
-- A file can be taken off (hidden, never erased: the encrypted file and its row stay as history) or replaced by a newer one.
-- Projects, assets and catalog items a party adds itself wait for an expert's review before they can go into a deal; rows made by
-- staff are «ok» from the start. A project keeps its province and the point picked on the map (degrees × 10^6); a party its province.
ALTER TABLE documents
  ADD COLUMN removed_at VARCHAR(32) NULL,
  ADD COLUMN removed_by INT UNSIGNED NULL,
  ADD COLUMN replaced_by INT UNSIGNED NULL;
ALTER TABLE projects
  ADD COLUMN province VARCHAR(40) NULL AFTER city,
  ADD COLUMN lat_e6 INT NULL CHECK (lat_e6 IS NULL OR lat_e6 BETWEEN -90000000 AND 90000000),
  ADD COLUMN lng_e6 INT NULL CHECK (lng_e6 IS NULL OR lng_e6 BETWEEN -180000000 AND 180000000),
  ADD COLUMN review_status VARCHAR(10) NOT NULL DEFAULT 'ok' CHECK (review_status IN ('pending', 'ok', 'rejected')),
  ADD COLUMN created_by INT UNSIGNED NULL,
  ADD COLUMN reviewed_by INT UNSIGNED NULL,
  ADD COLUMN review_note VARCHAR(300) NULL;
ALTER TABLE assets
  ADD COLUMN review_status VARCHAR(10) NOT NULL DEFAULT 'ok' CHECK (review_status IN ('pending', 'ok', 'rejected')),
  ADD COLUMN created_by INT UNSIGNED NULL,
  ADD COLUMN reviewed_by INT UNSIGNED NULL,
  ADD COLUMN review_note VARCHAR(300) NULL;
ALTER TABLE offerings
  ADD COLUMN review_status VARCHAR(10) NOT NULL DEFAULT 'ok' CHECK (review_status IN ('pending', 'ok', 'rejected')),
  ADD COLUMN created_by INT UNSIGNED NULL,
  ADD COLUMN reviewed_by INT UNSIGNED NULL,
  ADD COLUMN review_note VARCHAR(300) NULL;
ALTER TABLE parties
  ADD COLUMN province VARCHAR(40) NULL AFTER city;
