// Per-event configuration. Every competition rule that may differ between
// Light The Mic cities lives here and is editable from the admin dashboard.
//
// DEFAULT_CONFIG must never contain one city's details. A value that an event has not set stays
// empty ('' or 0), is listed by setupProblems() in lib/setup.ts, and stops the event from opening.

export interface EventConfig {
  // Schedule (ISO 8601 UTC, '' = not set). registration_opens null = open as soon as the event is active.
  registration_opens: string | null;
  registration_closes: string;
  correction_closes: string;
  voting_opens: string;
  voting_closes: string;
  timezone_label: string;            // shown after local times, e.g. "PHT"

  // Eligibility (0 or '' = not set)
  age_reference_date: string;        // YYYY-MM-DD, ages are computed on this date
  min_age: number;
  max_age: number;
  group_max_members: number;         // total performers including the contact person
  video_max_minutes: number;         // checked by human reviewers
  categories: string[];
  eligibility_note: string;          // optional extra requirement, e.g. "Open to residents of Nairobi County."

  // Rules shown at /<event>/rules. Lines starting with "# " are headings and "- " are list items.
  rules: string;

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

  // Prizes and promotion
  currency: string;                  // ISO 4217, e.g. "PHP". Each prize row also records its currency.
  promo_intro: string;               // first headline line, e.g. "Calling all"
  promo_headline: string;            // second headline line, e.g. "Christian artists!"
  promo_tagline: string;
  listed: boolean;                   // show on the platform's home page while active

  // Communication
  facebook_page_url: string;
  messenger_url: string;
  page_inbox_url: string;
  recruitment_url: string;           // '' = use the platform's own registration page
  consent_version: string;
  safeguarding_note: string;

  settings_version: string;          // changes on every save; refuses saves from an outdated page
}

export const DEFAULT_CONFIG: EventConfig = {
  registration_opens: null,
  registration_closes: '',
  correction_closes: '',
  voting_opens: '',
  voting_closes: '',
  timezone_label: '',
  age_reference_date: '',
  min_age: 0,
  max_age: 0,
  group_max_members: 0,
  video_max_minutes: 0,
  categories: ['Vocal Solo', 'Group / Band', 'Rap / Spoken Word', 'Instrumental', 'Dance / Movement', 'Other'],
  eligibility_note: '',
  rules: '',
  vote_policy: 'per_day_total',
  tie_break: 'judges',
  public_finalists: 0,
  judge_finalists: 0,
  late_approval_joins_voting: false,
  show_public_counts: false,
  email_voting_enabled: true,
  facebook_voting_enabled: false,
  sms_fallback_enabled: false,
  require_distinct_confirmer: false,
  ip_votes_per_hour_flag: 40,
  device_voters_flag: 3,
  currency: '',
  promo_intro: 'Calling all',
  promo_headline: 'Christian artists!',
  promo_tagline: 'Your Talent. His Glory.',
  listed: false,
  facebook_page_url: '',
  messenger_url: '',
  page_inbox_url: 'https://business.facebook.com/latest/inbox',
  recruitment_url: '',
  consent_version: '2026-12-v1',
  safeguarding_note:
    'Participant is under 18. Contact the parent/guardian first, include the guardian in every conversation, ' +
    'and never message a minor privately one-to-one. Two ministry team members should be aware of all communication.',
  settings_version: '',
};

/** The only settings a new event may copy from another one: how the ministry works, never what an event offers. */
export const COPYABLE_SETTINGS = [
  'facebook_page_url',
  'messenger_url',
  'page_inbox_url',
  'email_voting_enabled',
  'show_public_counts',
  'late_approval_joins_voting',
  'require_distinct_confirmer',
  'ip_votes_per_hour_flag',
  'device_voters_flag',
  'safeguarding_note',
] as const satisfies readonly (keyof EventConfig)[];

/** Starting settings for a new event. */
export function newEventConfig(copyFrom: EventConfig | null): EventConfig {
  const copied = copyFrom ? Object.fromEntries(COPYABLE_SETTINGS.map((k) => [k, copyFrom[k]])) : {};
  return withDefaults(copied);
}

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

export const finalistCount = (c: EventConfig): number => c.public_finalists + c.judge_finalists;

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export const numberWord = (n: number): string => NUMBER_WORDS[n] ?? String(n);

/**
 * Contradictions in the values that have been set; returns a list of problems. Values that are not set yet
 * are allowed here, so a draft can be saved half-finished. setupProblems() reports what is missing.
 */
export function validateConfig(c: EventConfig): string[] {
  const errors: string[] = [];
  const t = (s: string | null) => (s ? Date.parse(s) : NaN);
  for (const k of ['registration_opens', 'registration_closes', 'correction_closes', 'voting_opens', 'voting_closes'] as const) {
    if (c[k] && Number.isNaN(t(c[k]))) errors.push(`${k} is not a valid date/time`);
  }
  // A comparison with a date that is not set (NaN) is always false, so only complete pairs are checked.
  if (t(c.registration_opens) >= t(c.registration_closes)) errors.push('Registration must open before it closes.');
  if (t(c.registration_closes) > t(c.voting_opens)) errors.push('Registration must close before voting opens.');
  if (t(c.correction_closes) > t(c.voting_opens)) errors.push('Corrections must close before voting opens.');
  if (t(c.voting_opens) >= t(c.voting_closes)) errors.push('Voting must open before it closes.');
  if (c.min_age < 0 || c.max_age < 0 || (c.max_age && c.min_age > c.max_age)) errors.push('Age range is invalid.');
  if (c.group_max_members && c.group_max_members < 2) errors.push('Maximum group size must be at least 2.');
  if (c.public_finalists < 0 || c.judge_finalists < 0) errors.push('Finalist counts are invalid.');
  if (c.currency && !/^[A-Z]{3}$/.test(c.currency)) errors.push('Currency must be a 3-letter code such as PHP, USD or KES.');
  for (const k of ['facebook_page_url', 'messenger_url'] as const) {
    const v = c[k];
    if (v && !/^https:\/\/(www\.|m\.|web\.)?(facebook\.com|fb\.com|m\.me|messenger\.com)\//i.test(v)) {
      errors.push(`${k} must be a https://facebook.com/…, https://m.me/… or https://messenger.com/… link.`);
    }
  }
  for (const k of ['recruitment_url', 'page_inbox_url'] as const) {
    if (c[k] && !/^https:\/\//i.test(c[k])) errors.push(`${k} must start with https://`);
  }
  return errors;
}
