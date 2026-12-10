-- Production starts with the event in DRAFT: every public event page, registration and voting return
-- "not found"/closed, while /privacy (Facebook data deletion instructions) and /health stay public.
-- Open registration later from Admin > Settings > Status > active (after the go-live checks).
UPDATE events SET status = 'draft', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = 'cdo-2027';
