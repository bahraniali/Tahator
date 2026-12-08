-- 0.3 phase 4 (meeting 2: photos, plans and contract attachments): every file carries a kind label; a project plan may name a floor,
-- so a unit on that floor shows it too; catalog items take files (menu photos). Types are read from the first bytes, never from the name.
ALTER TABLE documents
  ADD COLUMN kind VARCHAR(20) NOT NULL DEFAULT 'other',
  ADD COLUMN floor INT NULL;
