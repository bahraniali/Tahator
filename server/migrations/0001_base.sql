-- Base: users, sessions, audit, idempotency, jobs, leader locks, documents, notifications. One company (decision 0011): no tenant table or tenant column.
-- Times are ISO-8601 UTC strings (VARCHAR(32)); business days are Tehran 'YYYY-MM-DD' (CHAR(10)); money is BIGINT rials.
CREATE TABLE users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(40) NOT NULL UNIQUE,
  display_name VARCHAR(200) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('staff', 'party')),
  party_id INT UNSIGNED NULL,
  bale_chat_id VARCHAR(64) NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  failed_count INT NOT NULL DEFAULT 0,
  locked_until VARCHAR(32) NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY users_party (party_id)
);

CREATE TABLE user_roles (
  user_id INT UNSIGNED NOT NULL,
  role VARCHAR(20) NOT NULL,
  PRIMARY KEY (user_id, role),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE sessions (
  id_hash CHAR(64) NOT NULL PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  csrf VARCHAR(64) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  last_seen_at VARCHAR(32) NOT NULL,
  expires_at VARCHAR(32) NOT NULL,
  KEY sessions_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE audit_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_user_id INT UNSIGNED NULL,
  action VARCHAR(60) NOT NULL,
  entity VARCHAR(40) NOT NULL,
  entity_id INT UNSIGNED NULL,
  meta TEXT NULL,
  at VARCHAR(32) NOT NULL,
  KEY audit_entity (entity, entity_id)
);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log is append-only';
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log is append-only';

CREATE TABLE idempotency (
  `key` VARCHAR(64) NOT NULL PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  result MEDIUMTEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL
);

CREATE TABLE jobs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  kind VARCHAR(40) NOT NULL,
  payload TEXT NOT NULL,
  dedupe_key VARCHAR(190) NULL UNIQUE,
  run_at VARCHAR(32) NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  attempts INT NOT NULL DEFAULT 0,
  last_error TEXT NULL,
  locked_by VARCHAR(64) NULL,
  locked_until VARCHAR(32) NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY jobs_due (status, run_at)
);

CREATE TABLE leader_locks (
  name VARCHAR(40) NOT NULL PRIMARY KEY,
  holder VARCHAR(64) NOT NULL,
  expires_at VARCHAR(32) NOT NULL
);

CREATE TABLE documents (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  owner_type VARCHAR(30) NOT NULL,
  owner_id INT UNSIGNED NOT NULL,
  name VARCHAR(255) NOT NULL,
  mime VARCHAR(100) NOT NULL,
  size INT UNSIGNED NOT NULL,
  sha256 CHAR(64) NOT NULL,
  storage_key VARCHAR(100) NOT NULL,
  uploaded_by INT UNSIGNED NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY documents_owner (owner_type, owner_id)
);

CREATE TABLE notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  party_id INT UNSIGNED NULL,
  title VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  link VARCHAR(255) NULL,
  read_at VARCHAR(32) NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY notifications_user (user_id, read_at),
  KEY notifications_party (party_id, read_at)
);
