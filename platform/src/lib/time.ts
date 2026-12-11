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

/**
 * Where an event's local time comes from: an IANA time zone name ("Asia/Manila", "America/New_York"),
 * which follows daylight saving time, or a fixed UTC offset in minutes. Events always use the name.
 */
export type Zone = string | number;

const zoneFormats = new Map<string, Intl.DateTimeFormat>();

function zoneFormat(zone: string): Intl.DateTimeFormat {
  let f = zoneFormats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    zoneFormats.set(zone, f);
  }
  return f;
}

/** True for a real IANA name such as "Africa/Nairobi" or "UTC" (not abbreviations or offsets). */
export function isTimeZone(zone: string): boolean {
  if (zone !== 'UTC' && !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+$/.test(zone)) return false;
  try {
    zoneFormat(zone);
    return true;
  } catch {
    return false;
  }
}

/** Minutes ahead of UTC at a given moment, including daylight saving time. */
export function offsetAt(at: number, zone: Zone): number {
  if (typeof zone === 'number') return zone;
  const p: Record<string, number> = {};
  for (const { type, value } of zoneFormat(zone).formatToParts(new Date(at))) p[type] = Number(value);
  const local = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((local - Math.floor(at / 1000) * 1000) / 60000);
}

/** e.g. "UTC+8" or "UTC-3:30" */
export function offsetLabel(at: number, zone: Zone): string {
  const o = offsetAt(at, zone);
  const abs = Math.abs(o);
  return `UTC${o < 0 ? '-' : '+'}${Math.floor(abs / 60)}${abs % 60 ? `:${String(abs % 60).padStart(2, '0')}` : ''}`;
}

/** The UTC moment when clocks in the zone show this local time (given as if it were UTC). */
function localToUtc(localMs: number, zone: Zone): number {
  const first = localMs - offsetAt(localMs, zone) * 60000;
  // The first guess can land on the wrong side of a daylight saving change; the second settles it.
  return localMs - offsetAt(first, zone) * 60000;
}

/** Local calendar day (YYYY-MM-DD). */
export function localDay(now: number, zone: Zone): string {
  return new Date(now + offsetAt(now, zone) * 60000).toISOString().slice(0, 10);
}

/** Local hour of the day, 0 to 23. */
export function localHour(now: number, zone: Zone): number {
  return new Date(now + offsetAt(now, zone) * 60000).getUTCHours();
}

/** Start of the next local day, as epoch ms. Days with a clock change are 23 or 25 hours long. */
export function nextLocalMidnight(now: number, zone: Zone): number {
  return localToUtc(Date.parse(`${localDay(now, zone)}T00:00:00.000Z`) + 86400000, zone);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function parts(iso: string, zone: Zone) {
  const d = new Date(ms(iso) + offsetAt(ms(iso), zone) * 60000);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  const time = h === 12 && m === 0 ? '12 noon' : h === 0 && m === 0 ? '12 midnight' : `${hour12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  return { d, time };
}

/** e.g. "Monday, January 11, 2027, 12 noon PHT" */
export function formatLocal(iso: string, zone: Zone, label: string): string {
  if (Number.isNaN(ms(iso))) return '';
  const { d, time } = parts(iso, zone);
  return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${time} ${label}`.trim();
}

/** e.g. "Jan 11, 6:00 PM" */
export function formatShort(iso: string, zone: Zone): string {
  if (Number.isNaN(ms(iso))) return '';
  const { d, time } = parts(iso, zone);
  return `${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}, ${time}`;
}

/** e.g. "Friday, January 29, 2027" */
export function formatLocalDate(iso: string, zone: Zone): string {
  if (Number.isNaN(ms(iso))) return '';
  const { d } = parts(iso, zone);
  return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

export function formatLocalTime(iso: string, zone: Zone): string {
  if (Number.isNaN(ms(iso))) return '';
  return parts(iso, zone).time;
}

/** Value for <input type="datetime-local"> in event local time. */
export function toLocalInput(iso: string | null, zone: Zone): string {
  if (!iso || Number.isNaN(ms(iso))) return '';
  return new Date(ms(iso) + offsetAt(ms(iso), zone) * 60000).toISOString().slice(0, 16);
}

/** Parse a datetime-local value entered in event local time to ISO UTC. */
export function fromLocalInput(value: string, zone: Zone): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  return new Date(localToUtc(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]), zone)).toISOString();
}

export function iso(now: number): string {
  return new Date(now).toISOString();
}
