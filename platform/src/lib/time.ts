import type { EventConfig } from './config.ts';

export type Phase = 'draft' | 'upcoming' | 'registration' | 'review' | 'voting' | 'closed' | 'archived';

const ms = (iso: string | null): number => (iso ? Date.parse(iso) : NaN);

/** Competition phase at a moment in time. Pure: drives every open/close decision. */
export function phaseAt(status: string, c: EventConfig, now: number): Phase {
  if (status === 'draft') return 'draft';
  if (status === 'archived') return 'archived';
  if (c.registration_opens && now < ms(c.registration_opens)) return 'upcoming';
  if (now < ms(c.registration_closes)) return 'registration';
  if (now < ms(c.voting_opens)) return 'review';
  if (now < ms(c.voting_closes)) return 'voting';
  return 'closed';
}

export const canRegister = (status: string, c: EventConfig, now: number) => phaseAt(status, c, now) === 'registration';

/** Artists may edit a returned application until the correction deadline. */
export function canArtistCorrect(status: string, c: EventConfig, now: number): boolean {
  const p = phaseAt(status, c, now);
  return (p === 'registration' || p === 'review') && now < ms(c.correction_closes);
}

/** A replacement link for an unavailable video may be sent until voting closes. */
export function canReplaceVideo(status: string, c: EventConfig, now: number): boolean {
  const p = phaseAt(status, c, now);
  return p === 'registration' || p === 'review' || p === 'voting';
}

/** No contestant may join after voting begins unless the event explicitly allows it. */
export function canApprove(c: EventConfig, now: number): boolean {
  return c.late_approval_joins_voting || now < ms(c.voting_opens);
}

export const canVote = (status: string, c: EventConfig, now: number) => phaseAt(status, c, now) === 'voting';

/** Local calendar day (YYYY-MM-DD) for a fixed UTC offset (Asia/Manila has no DST). */
export function localDay(now: number, offsetMinutes: number): string {
  return new Date(now + offsetMinutes * 60000).toISOString().slice(0, 10);
}

/** Start of the next local day, as epoch ms. */
export function nextLocalMidnight(now: number, offsetMinutes: number): number {
  const day = localDay(now, offsetMinutes);
  return Date.parse(`${day}T00:00:00.000Z`) + 86400000 - offsetMinutes * 60000;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function parts(iso: string, offsetMinutes: number) {
  const d = new Date(ms(iso) + offsetMinutes * 60000);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  const time = h === 12 && m === 0 ? '12 noon' : h === 0 && m === 0 ? '12 midnight' : `${hour12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  return { d, time };
}

/** e.g. "Monday, January 11, 2027, 12 noon PHT" */
export function formatLocal(iso: string, offsetMinutes: number, label = 'PHT'): string {
  if (Number.isNaN(ms(iso))) return '';
  const { d, time } = parts(iso, offsetMinutes);
  return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${time} ${label}`.trim();
}

/** e.g. "Jan 11, 6:00 PM" */
export function formatShort(iso: string, offsetMinutes: number): string {
  if (Number.isNaN(ms(iso))) return '';
  const { d, time } = parts(iso, offsetMinutes);
  return `${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}, ${time}`;
}

/** e.g. "Friday, January 29, 2027" */
export function formatLocalDate(iso: string, offsetMinutes: number): string {
  if (Number.isNaN(ms(iso))) return '';
  const { d } = parts(iso, offsetMinutes);
  return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

export function formatLocalTime(iso: string, offsetMinutes: number): string {
  if (Number.isNaN(ms(iso))) return '';
  return parts(iso, offsetMinutes).time;
}

/** Value for <input type="datetime-local"> in event local time. */
export function toLocalInput(iso: string | null, offsetMinutes: number): string {
  if (!iso || Number.isNaN(ms(iso))) return '';
  return new Date(ms(iso) + offsetMinutes * 60000).toISOString().slice(0, 16);
}

/** Parse a datetime-local value entered in event local time to ISO UTC. */
export function fromLocalInput(value: string, offsetMinutes: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - offsetMinutes * 60000;
  return new Date(utc).toISOString();
}

export function iso(now: number): string {
  return new Date(now).toISOString();
}
