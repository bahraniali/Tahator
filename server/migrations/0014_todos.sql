-- 0.3 phase 5 (decision 0027): free tasks beside the stage tasks of a case — assignee, deadline, priority, checklist,
-- an optional link to a case, party, project or deal, a repeat, and reminders sent once per kind.

CREATE TABLE todos (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  note TEXT NULL,
  assignee_user_id INT UNSIGNED NOT NULL,
  created_by INT UNSIGNED NOT NULL,
  due_day CHAR(10) NULL,
  priority TINYINT NOT NULL DEFAULT 2 CHECK (priority IN (1, 2, 3)),
  state VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'done', 'cancelled')),
  done_by INT UNSIGNED NULL,
  done_at VARCHAR(32) NULL,
  link_type VARCHAR(10) NULL CHECK (link_type IS NULL OR link_type IN ('case', 'party', 'project', 'deal')),
  link_id INT UNSIGNED NULL,
  recur VARCHAR(8) NULL CHECK (recur IS NULL OR recur IN ('daily', 'weekly', 'monthly')),
  series_id INT UNSIGNED NULL,
  next_id INT UNSIGNED NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY todos_assignee (assignee_user_id, state),
  KEY todos_link (link_type, link_id),
  KEY todos_due (state, due_day),
  FOREIGN KEY (assignee_user_id) REFERENCES users(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE todo_checks (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  todo_id INT UNSIGNED NOT NULL,
  label VARCHAR(200) NOT NULL,
  done TINYINT(1) NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  KEY todo_checks_todo (todo_id),
  FOREIGN KEY (todo_id) REFERENCES todos(id)
);

CREATE TABLE todo_reminders (
  todo_id INT UNSIGNED NOT NULL,
  kind VARCHAR(8) NOT NULL,
  at VARCHAR(32) NOT NULL,
  PRIMARY KEY (todo_id, kind),
  FOREIGN KEY (todo_id) REFERENCES todos(id)
);
