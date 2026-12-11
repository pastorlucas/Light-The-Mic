-- Adds the 'coordinator' role: reviews applications for one event, without access to settings, votes or results.
-- SQLite cannot change a CHECK in place, so the table is rebuilt. Existing roles are copied unchanged.
CREATE TABLE role_assignments_new (
  email TEXT NOT NULL REFERENCES admin_users(email),
  event_id TEXT NOT NULL,                    -- an event id, or '*' for all events (never for a coordinator)
  role TEXT NOT NULL CHECK (role IN ('super_admin','event_admin','coordinator','judge')),
  notify_new INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (email, event_id, role),
  CHECK (role != 'coordinator' OR event_id != '*')
);
INSERT INTO role_assignments_new (email, event_id, role, notify_new, created_at)
  SELECT email, event_id, role, notify_new, created_at FROM role_assignments;
DROP TABLE role_assignments;
ALTER TABLE role_assignments_new RENAME TO role_assignments;
