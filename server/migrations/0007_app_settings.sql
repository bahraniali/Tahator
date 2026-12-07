-- Company-wide settings that the system manager changes from the settings pages (first: the main colour).
CREATE TABLE app_settings (
  k VARCHAR(64) NOT NULL PRIMARY KEY,
  v VARCHAR(500) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  updated_by INT UNSIGNED NULL
);
