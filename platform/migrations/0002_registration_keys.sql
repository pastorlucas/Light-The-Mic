-- Database-level protection against duplicate registrations, including simultaneous submissions.
-- Each active entry claims keys inside the same atomic batch that creates or edits it:
--   name:<normalised stage name>        every entry (solo or group)
--   person:<HMAC(name|dob|mobile)>       solo entries only
--   person:<HMAC(name|dob|email)>        solo entries only
-- The primary key makes a second claim of the same key fail, rolling back the whole registration.
-- Withdrawing an entry releases its keys. Group entries never claim person keys, so a solo artist may
-- also enter a group, and different people may share a mobile number or email.
CREATE TABLE IF NOT EXISTS registration_keys (
  event_id   TEXT NOT NULL REFERENCES events(id),
  key        TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('stageName', 'person')),
  artist_id  TEXT NOT NULL REFERENCES artists(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (event_id, key)
);
CREATE INDEX IF NOT EXISTS idx_registration_keys_artist ON registration_keys(artist_id);
