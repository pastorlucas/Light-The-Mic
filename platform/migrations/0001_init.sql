-- Light The Mic competition platform: initial schema.
-- Every competition record carries event_id so the system serves every future city.
-- Private participant data (artists, group_members, guardians, comm_log) is kept
-- separate from the public profile (artist_profiles); public pages read only published profiles.

CREATE TABLE events (
  id TEXT PRIMARY KEY,                       -- e.g. 'cdo-2027'
  name TEXT NOT NULL,                        -- 'Light The Mic CDO 2027'
  short_name TEXT NOT NULL,                  -- 'CDO 2027'
  city TEXT NOT NULL,
  country TEXT NOT NULL,
  venue TEXT NOT NULL,
  starts_at TEXT NOT NULL,                   -- ISO UTC
  timezone TEXT NOT NULL DEFAULT 'Asia/Manila',
  utc_offset_minutes INTEGER NOT NULL DEFAULT 480,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','archived')),
  id_prefix TEXT NOT NULL,                   -- 'LTM-CDO' -> LTM-CDO-0024
  reg_seq INTEGER NOT NULL DEFAULT 0,
  config TEXT NOT NULL DEFAULT '{}',
  results_locked_at TEXT,
  results_locked_by TEXT,
  finalists_published_at TEXT,
  finalists_published_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE prizes (
  event_id TEXT NOT NULL REFERENCES events(id),
  rank INTEGER NOT NULL,
  label TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'PHP',
  PRIMARY KEY (event_id, rank)
);

-- PRIVATE applicant record.
CREATE TABLE artists (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  reg_number TEXT NOT NULL UNIQUE,
  contact_name TEXT NOT NULL,
  date_of_birth TEXT NOT NULL,
  age_at_event INTEGER NOT NULL,
  is_group INTEGER NOT NULL DEFAULT 0,
  email TEXT,
  mobile TEXT,
  facebook_contact TEXT NOT NULL,
  city TEXT NOT NULL,
  country TEXT NOT NULL,
  church TEXT,
  guardian_required INTEGER NOT NULL DEFAULT 0,
  rules_accepted_at TEXT NOT NULL,
  copyright_confirmed_at TEXT NOT NULL,
  publish_consent_at TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  announcements_opt_in INTEGER NOT NULL DEFAULT 0,
  announcements_opt_in_at TEXT,
  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted','needs_correction','resubmitted','approved','rejected','withdrawn')),
  status_message TEXT,
  contact_status TEXT NOT NULL DEFAULT 'not_contacted'
    CHECK (contact_status IN ('not_contacted','awaiting_reply','connected','unreachable')),
  token_version INTEGER NOT NULL DEFAULT 1,
  status_token_hash TEXT NOT NULL UNIQUE,
  ip_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  reviewed_at TEXT,
  reviewed_by TEXT,
  approved_at TEXT
);
CREATE INDEX idx_artists_event_status ON artists(event_id, status);
CREATE INDEX idx_artists_ip ON artists(event_id, ip_hash);

-- PUBLIC profile (visible only when published = 1).
CREATE TABLE artist_profiles (
  artist_id TEXT PRIMARY KEY REFERENCES artists(id),
  event_id TEXT NOT NULL REFERENCES events(id),
  slug TEXT NOT NULL,
  stage_name TEXT NOT NULL,
  category TEXT NOT NULL,
  public_city TEXT,
  hide_city INTEGER NOT NULL DEFAULT 0,
  bio TEXT NOT NULL,
  photo_key TEXT,
  og_key TEXT,
  video_platform TEXT NOT NULL CHECK (video_platform IN ('youtube','facebook')),
  video_url TEXT NOT NULL,
  video_id TEXT,
  video_title TEXT,
  video_status TEXT NOT NULL DEFAULT 'unchecked' CHECK (video_status IN ('unchecked','ok','broken')),
  video_checked_at TEXT,
  pending_video_platform TEXT,
  pending_video_url TEXT,
  pending_video_id TEXT,
  pending_video_at TEXT,
  published INTEGER NOT NULL DEFAULT 0,
  UNIQUE (event_id, slug)
);
CREATE INDEX idx_profiles_event_pub ON artist_profiles(event_id, published);

CREATE TABLE group_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id TEXT NOT NULL REFERENCES artists(id),
  event_id TEXT NOT NULL REFERENCES events(id),
  name TEXT NOT NULL,
  date_of_birth TEXT NOT NULL,
  age_at_event INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_members_artist ON group_members(artist_id);

CREATE TABLE guardians (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id TEXT NOT NULL REFERENCES artists(id),
  event_id TEXT NOT NULL REFERENCES events(id),
  minor_name TEXT NOT NULL,
  guardian_name TEXT NOT NULL,
  relationship TEXT NOT NULL,
  mobile TEXT NOT NULL,
  email TEXT,
  facebook_contact TEXT,
  consent_stated_at TEXT NOT NULL,
  verified_at TEXT,
  verified_by TEXT,
  verification_method TEXT,
  verification_note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_guardians_artist ON guardians(artist_id);

CREATE TABLE review_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id TEXT NOT NULL REFERENCES artists(id),
  event_id TEXT NOT NULL REFERENCES events(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  message TEXT,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_review_artist ON review_events(artist_id);

CREATE TABLE comm_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id TEXT NOT NULL REFERENCES artists(id),
  event_id TEXT NOT NULL REFERENCES events(id),
  channel TEXT NOT NULL CHECK (channel IN ('messenger','email','sms','call','in_person','other')),
  direction TEXT NOT NULL CHECK (direction IN ('outbound','inbound')),
  recipient TEXT NOT NULL CHECK (recipient IN ('artist','guardian')),
  template TEXT,
  note TEXT,
  admin_email TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_comm_artist ON comm_log(artist_id);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT,
  artist_id TEXT,
  kind TEXT NOT NULL,
  to_address TEXT NOT NULL,
  subject TEXT,
  status TEXT NOT NULL CHECK (status IN ('sent','failed','skipped')),
  provider_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_notifications_kind ON notifications(event_id, kind);

CREATE TABLE admin_users (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE role_assignments (
  email TEXT NOT NULL REFERENCES admin_users(email),
  event_id TEXT NOT NULL,                    -- an event id, or '*' for all events
  role TEXT NOT NULL CHECK (role IN ('super_admin','event_admin','judge')),
  notify_new INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (email, event_id, role)
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  detail TEXT,
  ip_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_event ON audit_log(event_id, created_at);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

-- Voting -------------------------------------------------------------------
CREATE TABLE voters (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  method TEXT NOT NULL CHECK (method IN ('email','facebook','sms')),
  identity_hash TEXT NOT NULL,               -- HMAC of normalised email / Facebook app-scoped id
  email_domain TEXT,
  blocked INTEGER NOT NULL DEFAULT 0,
  blocked_reason TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  UNIQUE (event_id, method, identity_hash)
);

CREATE TABLE voter_sessions (
  token_hash TEXT PRIMARY KEY,
  voter_id TEXT NOT NULL REFERENCES voters(id),
  event_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE email_otps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  email_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  ip_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_otps_email ON email_otps(event_id, email_hash);

CREATE TABLE votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL REFERENCES events(id),
  artist_id TEXT NOT NULL REFERENCES artists(id),
  voter_id TEXT NOT NULL REFERENCES voters(id),
  vote_day TEXT NOT NULL,                    -- local calendar day (Asia/Manila)
  status TEXT NOT NULL DEFAULT 'counted' CHECK (status IN ('counted','pending_review','invalidated')),
  ip_hash TEXT,
  asn INTEGER,
  country TEXT,
  device_hash TEXT,
  created_at TEXT NOT NULL,
  reviewed_by TEXT,
  reviewed_at TEXT,
  UNIQUE (event_id, voter_id, vote_day)      -- one verified vote per voter per day, whole competition
);
CREATE INDEX idx_votes_artist ON votes(event_id, artist_id, status);
CREATE INDEX idx_votes_ip ON votes(event_id, ip_hash, created_at);
CREATE INDEX idx_votes_device ON votes(event_id, device_hash);
CREATE INDEX idx_votes_status ON votes(event_id, status);

CREATE TABLE vote_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vote_id INTEGER NOT NULL REFERENCES votes(id),
  event_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_flags_vote ON vote_flags(vote_id);

-- Results and finalists ------------------------------------------------------
CREATE TABLE results (
  event_id TEXT NOT NULL REFERENCES events(id),
  artist_id TEXT NOT NULL REFERENCES artists(id),
  counted_votes INTEGER NOT NULL,
  rank INTEGER NOT NULL,
  locked_at TEXT NOT NULL,
  PRIMARY KEY (event_id, artist_id)
);

CREATE TABLE judge_picks (
  event_id TEXT NOT NULL REFERENCES events(id),
  judge_email TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('finalist','tiebreak')),
  artist_id TEXT NOT NULL REFERENCES artists(id),
  rank INTEGER NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (event_id, judge_email, kind, artist_id)
);

CREATE TABLE finalists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL REFERENCES events(id),
  artist_id TEXT NOT NULL REFERENCES artists(id),
  source TEXT NOT NULL CHECK (source IN ('public_vote','public_tiebreak','judges')),
  position INTEGER NOT NULL,
  note TEXT,
  proposed_by TEXT NOT NULL,
  proposed_at TEXT NOT NULL,
  confirmed_by TEXT,
  confirmed_at TEXT,
  UNIQUE (event_id, artist_id),              -- prevents duplicate finalist selections
  UNIQUE (event_id, position)
);
