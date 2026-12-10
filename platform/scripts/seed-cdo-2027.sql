-- Light The Mic CDO 2027. All times are stored in UTC; Asia/Manila is UTC+8 with no DST.
--   Registration & video links close  Jan 11, 2027 12:00 noon PHT  = 04:00Z
--   Correction deadline               Jan 11, 2027  4:00 PM   PHT  = 08:00Z
--   Public voting opens               Jan 11, 2027  6:00 PM   PHT  = 10:00Z
--   Public voting closes              Jan 22, 2027  6:00 PM   PHT  = 10:00Z
--   Live competition                  Jan 29, 2027  6:00 PM   PHT  = 10:00Z
-- The event is created as DRAFT (registration and voting closed). Keep it that way: this file also runs in
-- production. Local development and tests open the event in seed-dev-admins.sql.
INSERT INTO events (id, name, short_name, city, country, venue, starts_at, timezone, utc_offset_minutes, status, id_prefix, reg_seq, config, created_at, updated_at)
VALUES (
  'cdo-2027',
  'Light The Mic CDO 2027',
  'CDO 2027',
  'Cagayan de Oro',
  'Philippines',
  'Misamis Oriental General Comprehensive High School',
  '2027-01-29T10:00:00.000Z',
  'Asia/Manila',
  480,
  'draft',
  'LTM-CDO',
  0,
  '{"registration_opens":null,"registration_closes":"2027-01-11T04:00:00.000Z","correction_closes":"2027-01-11T08:00:00.000Z","voting_opens":"2027-01-11T10:00:00.000Z","voting_closes":"2027-01-22T10:00:00.000Z","timezone_label":"PHT","age_reference_date":"2027-01-29","min_age":16,"max_age":35,"group_max_members":10,"video_max_minutes":5,"categories":["Vocal Solo","Group / Band","Rap / Spoken Word","Instrumental","Dance / Movement","Other"],"vote_policy":"per_day_total","tie_break":"judges","public_finalists":2,"judge_finalists":3,"late_approval_joins_voting":false,"show_public_counts":false,"email_voting_enabled":true,"facebook_voting_enabled":false,"sms_fallback_enabled":false,"require_distinct_confirmer":false,"facebook_page_url":"","messenger_url":"","recruitment_url":"https://lightthemic.com/CDO/artists/","consent_version":"2026-12-v1"}',
  '2026-12-10T00:00:00.000Z',
  '2026-12-10T00:00:00.000Z'
);

INSERT INTO prizes (event_id, rank, label, amount, currency) VALUES
  ('cdo-2027', 1, 'Grand Prize', 25000, 'PHP'),
  ('cdo-2027', 2, 'Second Place', 8000, 'PHP'),
  ('cdo-2027', 3, 'Third Place', 2000, 'PHP');
