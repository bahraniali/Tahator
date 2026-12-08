-- 0.3 phase 3 (owner 2026-12-08): new roles with chosen permissions, and changed permissions for the ready roles.
-- A ready role (broker, legal, …) has a row only when its permissions were changed; a new role always has one.
-- base_role routes board tasks and approvals (a new role «حقوقی ارشد» based on legal gets legal's tasks).
CREATE TABLE roles (
  `key` VARCHAR(20) NOT NULL PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  base_role VARCHAR(20) NULL,
  permissions TEXT NOT NULL,
  builtin TINYINT(1) NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  updated_by INT UNSIGNED NULL,
  updated_at VARCHAR(32) NOT NULL,
  UNIQUE KEY roles_name (name)
);
