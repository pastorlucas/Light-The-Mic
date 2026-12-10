// Per-event configuration. Every competition rule that may differ between
// Light The Mic cities lives here and is editable from the admin dashboard.

export interface EventConfig {
  // Schedule (ISO 8601 UTC). registration_opens null = open as soon as the event is active.
  registration_opens: string | null;
  registration_closes: string;
  correction_closes: string;
  voting_opens: string;
  voting_closes: string;
  timezone_label: string;            // shown after local times, e.g. "PHT"

  // Eligibility
  age_reference_date: string;        // YYYY-MM-DD, ages are computed on this date
  min_age: number;
  max_age: number;
  group_max_members: number;         // total performers including the contact person
  video_max_minutes: number;         // checked by human reviewers
  categories: string[];

  // Voting and finalists
  vote_policy: 'per_day_total';      // one verified vote per voter per local calendar day
  tie_break: 'judges';               // ties at the public-vote cut-off are resolved by the judging panel
  public_finalists: number;
  judge_finalists: number;
  late_approval_joins_voting: boolean;
  show_public_counts: boolean;
  email_voting_enabled: boolean;
  facebook_voting_enabled: boolean;
  sms_fallback_enabled: boolean;
  require_distinct_confirmer: boolean;
  ip_votes_per_hour_flag: number;    // votes from one network per hour before votes are held for review
  device_voters_flag: number;        // distinct voters on one device before votes are held for review

  // Communication
  facebook_page_url: string;
  messenger_url: string;
  page_inbox_url: string;
  recruitment_url: string;
  consent_version: string;
  safeguarding_note: string;
}

export const DEFAULT_CONFIG: EventConfig = {
  registration_opens: null,
  registration_closes: '2027-01-11T04:00:00.000Z',
  correction_closes: '2027-01-11T08:00:00.000Z',
  voting_opens: '2027-01-11T10:00:00.000Z',
  voting_closes: '2027-01-22T10:00:00.000Z',
  timezone_label: 'PHT',
  age_reference_date: '2027-01-29',
  min_age: 16,
  max_age: 35,
  group_max_members: 10,
  video_max_minutes: 5,
  categories: ['Vocal Solo', 'Group / Band', 'Rap / Spoken Word', 'Instrumental', 'Dance / Movement', 'Other'],
  vote_policy: 'per_day_total',
  tie_break: 'judges',
  public_finalists: 2,
  judge_finalists: 3,
  late_approval_joins_voting: false,
  show_public_counts: false,
  email_voting_enabled: true,
  facebook_voting_enabled: false,
  sms_fallback_enabled: false,
  require_distinct_confirmer: false,
  ip_votes_per_hour_flag: 40,
  device_voters_flag: 3,
  facebook_page_url: '',
  messenger_url: '',
  page_inbox_url: 'https://business.facebook.com/latest/inbox',
  recruitment_url: 'https://lightthemic.com/CDO/artists/',
  consent_version: '2026-12-v1',
  safeguarding_note:
    'Participant is under 18. Contact the parent/guardian first, include the guardian in every conversation, ' +
    'and never message a minor privately one-to-one. Two ministry team members should be aware of all communication.',
};

export function withDefaults(raw: unknown): EventConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...DEFAULT_CONFIG };
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (key in obj && obj[key] !== undefined) out[key] = obj[key];
  }
  return out as unknown as EventConfig;
}

export function parseConfig(json: string | null | undefined): EventConfig {
  try {
    return withDefaults(JSON.parse(json || '{}'));
  } catch {
    return withDefaults({});
  }
}

/** Basic sanity checks on a full configuration; returns a list of problems. */
export function validateConfig(c: EventConfig): string[] {
  const errors: string[] = [];
  const t = (s: string | null) => (s ? Date.parse(s) : NaN);
  const order: [string, number][] = [
    ['registration_closes', t(c.registration_closes)],
    ['voting_opens', t(c.voting_opens)],
    ['voting_closes', t(c.voting_closes)],
  ];
  for (const [k, v] of order) if (Number.isNaN(v)) errors.push(`${k} is not a valid date/time`);
  if (c.registration_opens && Number.isNaN(t(c.registration_opens))) errors.push('registration_opens is not a valid date/time');
  if (Number.isNaN(t(c.correction_closes))) errors.push('correction_closes is not a valid date/time');
  if (!errors.length) {
    if (c.registration_opens && t(c.registration_opens) >= t(c.registration_closes)) errors.push('Registration must open before it closes.');
    if (t(c.registration_closes) > t(c.voting_opens)) errors.push('Registration must close before voting opens.');
    if (t(c.correction_closes) > t(c.voting_opens)) errors.push('Corrections must close before voting opens.');
    if (t(c.voting_opens) >= t(c.voting_closes)) errors.push('Voting must open before it closes.');
  }
  if (!(c.min_age >= 1 && c.max_age >= c.min_age)) errors.push('Age range is invalid.');
  if (!(c.group_max_members >= 2)) errors.push('Maximum group size must be at least 2.');
  if (!(c.public_finalists >= 0 && c.judge_finalists >= 0 && c.public_finalists + c.judge_finalists >= 1)) errors.push('Finalist counts are invalid.');
  if (!Array.isArray(c.categories) || !c.categories.length) errors.push('At least one category is required.');
  for (const k of ['facebook_page_url', 'messenger_url'] as const) {
    const v = c[k];
    if (v && !/^https:\/\/(www\.|m\.|web\.)?(facebook\.com|fb\.com|m\.me|messenger\.com)\//i.test(v)) {
      errors.push(`${k} must be a https://facebook.com/…, https://m.me/… or https://messenger.com/… link.`);
    }
  }
  return errors;
}
