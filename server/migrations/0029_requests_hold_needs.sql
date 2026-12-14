-- One entry for everything incoming (owner 2026-12-14): a request is the envelope (who, which project, how paid, how urgent, from where)
-- and a need is one item of a request. A request is a need by default; a supplier's offer of goods or services and an asset on offer
-- are the other kinds. «خرید نقدی» is no longer a kind of its own: it is a need paid in cash.
-- A need filed from the portal waits as «new» until an expert accepts its request; staff-filed needs start open.
ALTER TABLE requests
  MODIFY direction VARCHAR(10) NOT NULL CHECK (direction IN ('offer', 'need', 'purchase', 'asset')),
  MODIFY category VARCHAR(60) NULL,
  ADD COLUMN project_id INT UNSIGNED NULL AFTER party_id,
  ADD COLUMN mode VARCHAR(8) NULL CHECK (mode IS NULL OR mode IN ('barter', 'cash', 'both')) AFTER direction,
  ADD COLUMN closed_note VARCHAR(300) NULL AFTER status,
  ADD COLUMN migrated_need_id INT UNSIGNED NULL,
  ADD KEY requests_project (project_id),
  ADD FOREIGN KEY (project_id) REFERENCES projects(id);

UPDATE requests SET direction = 'need', mode = 'cash' WHERE direction = 'purchase';

ALTER TABLE needs MODIFY status VARCHAR(8) NOT NULL DEFAULT 'open' CHECK (status IN ('new', 'open', 'done', 'dropped'));

-- every need that was recorded on its own gets a one-item request, so each need has its request
INSERT INTO requests (party_id, project_id, direction, mode, category, category_id, title, est_value_rials, urgency, status, source, created_by, created_at, migrated_need_id)
  SELECT n.builder_party_id, n.project_id, 'need', n.mode, c.name, n.category_id, n.title, n.est_value_rials, 'normal',
         IF(n.status = 'open', 'in_case', 'closed'), 'staff', n.created_by, n.created_at, n.id
  FROM needs n LEFT JOIN categories c ON c.id = n.category_id WHERE n.request_id IS NULL;
UPDATE needs n JOIN requests r ON r.migrated_need_id = n.id SET n.request_id = r.id;
ALTER TABLE requests DROP COLUMN migrated_need_id;

-- a request taken before this change keeps its project from its need
UPDATE requests r JOIN needs n ON n.request_id = r.id SET r.project_id = n.project_id WHERE r.project_id IS NULL AND n.project_id IS NOT NULL;
