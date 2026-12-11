// Is an event completely set up? Used before an event opens, and again before every registration.
import type { Env } from '../types.ts';
import type { EventRec } from './db.ts';
import { finalistCount } from './config.ts';
import { isTimeZone } from './time.ts';

/** Everything still missing before the public may see the event (empty = ready). Does not depend on the current time. */
export function setupProblems(e: EventRec): string[] {
  const c = e.config;
  const out: string[] = [];
  const need = (ok: unknown, what: string) => {
    if (!ok) out.push(what);
  };
  const date = (s: string) => !Number.isNaN(Date.parse(s));
  need(e.name && e.short_name, 'Event name and short name');
  need(e.city && e.country && e.venue, 'City, country and venue');
  need(/^[A-Z0-9-]{3,16}$/.test(e.id_prefix), 'Registration number prefix');
  need(isTimeZone(e.timezone), 'Time zone');
  need(c.timezone_label, 'Time zone label');
  need(date(e.starts_at), 'Live event date and time');
  need(date(c.registration_closes), 'Registration closing time');
  need(date(c.correction_closes), 'Corrections closing time');
  need(date(c.voting_opens), 'Voting opening time');
  need(date(c.voting_closes), 'Voting closing time');
  need(date(c.age_reference_date), 'Date on which ages are calculated');
  need(c.min_age >= 1 && c.max_age >= c.min_age, 'Minimum and maximum age');
  need(c.group_max_members >= 2, 'Maximum group size (at least 2)');
  need(c.video_max_minutes >= 1, 'Maximum video length');
  need(c.categories.length, 'Performance categories');
  need(finalistCount(c) >= 1, 'Number of finalists');
  need(e.prizes.length, 'At least one prize');
  need(/^[A-Z]{3}$/.test(eventCurrency(e)), 'Currency');
  need(c.rules.trim().length >= 40, 'Competition rules');
  need(c.email_voting_enabled || c.facebook_voting_enabled, 'A voting method');
  return out;
}

/** Prizes record their own currency; the setting covers events whose prizes are not entered yet. */
export const eventCurrency = (e: EventRec): string => e.prizes[0]?.currency || e.config.currency;

/** Where recruitment QR codes and posters lead: the event's own recruitment page, or its registration page. */
export const recruitmentUrl = (env: Env, e: EventRec): string => e.config.recruitment_url || `${env.PUBLIC_BASE_URL}/${e.id}/register`;
