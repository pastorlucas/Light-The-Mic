-- Development-only: opens the event and adds test administrator accounts. Never run against production.
UPDATE events SET status = 'active' WHERE id = 'cdo-2027';
INSERT INTO admin_users (email, name, active, created_at) VALUES
  ('admin@example.org', 'Dev Super Admin', 1, '2026-12-10T00:00:00.000Z'),
  ('cdo-admin@example.org', 'Dev CDO Admin', 1, '2026-12-10T00:00:00.000Z'),
  ('judge1@example.org', 'Dev Judge One', 1, '2026-12-10T00:00:00.000Z'),
  ('judge2@example.org', 'Dev Judge Two', 1, '2026-12-10T00:00:00.000Z');
INSERT INTO role_assignments (email, event_id, role, notify_new, created_at) VALUES
  ('admin@example.org', '*', 'super_admin', 1, '2026-12-10T00:00:00.000Z'),
  ('cdo-admin@example.org', 'cdo-2027', 'event_admin', 1, '2026-12-10T00:00:00.000Z'),
  ('judge1@example.org', 'cdo-2027', 'judge', 0, '2026-12-10T00:00:00.000Z'),
  ('judge2@example.org', 'cdo-2027', 'judge', 0, '2026-12-10T00:00:00.000Z');
