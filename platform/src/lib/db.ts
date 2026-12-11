import type { D1Database, Env } from '../types.ts';
import { parseConfig, type EventConfig } from './config.ts';
import { base64url, hmacBytes, hmacHex, sha256Hex } from './crypto.ts';
import { slugify } from './ids.ts';
import { isTimeZone, iso, type Zone } from './time.ts';

export interface Prize {
  rank: number;
  label: string;
  amount: number;
  currency: string;
}

export interface EventRec {
  id: string;
  name: string;
  short_name: string;
  city: string;
  country: string;
  venue: string;
  starts_at: string;
  timezone: string;            // IANA name, e.g. "Asia/Manila"; '' until the event is set up
  utc_offset_minutes: number;  // only a fallback while the time zone is not set; never use it directly
  zone: Zone;                  // use this for every local time
  status: string;
  id_prefix: string;
  reg_seq: number;
  results_locked_at: string | null;
  results_locked_by: string | null;
  finalists_published_at: string | null;
  finalists_published_by: string | null;
  config: EventConfig;
  prizes: Prize[];
}

export async function getEvent(db: D1Database, id: string): Promise<EventRec | null> {
  if (!/^[a-z0-9-]{2,40}$/.test(id)) return null;
  const row = await db.prepare('SELECT * FROM events WHERE id = ?').bind(id).first<Record<string, unknown>>();
  if (!row) return null;
  const prizes = await db
    .prepare('SELECT rank, label, amount, currency FROM prizes WHERE event_id = ? ORDER BY rank')
    .bind(id)
    .all<Prize>();
  const e = row as unknown as EventRec;
  return { ...e, zone: isTimeZone(e.timezone) ? e.timezone : e.utc_offset_minutes, config: parseConfig(row.config as string), prizes: prizes.results };
}

export async function listEvents(db: D1Database): Promise<{ id: string; name: string; status: string; starts_at: string }[]> {
  const r = await db.prepare('SELECT id, name, status, starts_at FROM events ORDER BY starts_at DESC').all<{ id: string; name: string; status: string; starts_at: string }>();
  return r.results;
}

export const totalPrizes = (e: EventRec) => e.prizes.reduce((s, p) => s + p.amount, 0);

export interface AuditEntry {
  eventId: string | null;
  actor: string;
  action: string;
  entity?: string | null;
  entityId?: string | null;
  detail?: unknown;
  ipHash?: string | null;
}

/** `onlyIf` (an SQL condition and its values) records the entry only when the change it describes was really made. */
export function auditStmt(db: D1Database, a: AuditEntry, now: number, onlyIf: { sql: string; values: unknown[] } = { sql: '1 = 1', values: [] }) {
  return db
    .prepare(`INSERT INTO audit_log (event_id, actor, action, entity, entity_id, detail, ip_hash, created_at) SELECT ?,?,?,?,?,?,?,? WHERE ${onlyIf.sql}`)
    .bind(
      a.eventId,
      a.actor,
      a.action,
      a.entity ?? null,
      a.entityId ?? null,
      a.detail === undefined ? null : JSON.stringify(a.detail),
      a.ipHash ?? null,
      iso(now),
      ...onlyIf.values,
    );
}

export async function audit(db: D1Database, a: AuditEntry, now: number): Promise<void> {
  await auditStmt(db, a, now).run();
}

/** Fixed-window rate limit. Returns true when the action is allowed. */
export async function rateLimit(db: D1Database, key: string, limit: number, windowSec: number, now: number): Promise<boolean> {
  const win = Math.floor(now / 1000 / windowSec);
  const row = await db
    .prepare(
      'INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET count = count + 1 RETURNING count',
    )
    .bind(`${key}:${win}`, win * windowSec)
    .first<{ count: number }>();
  return (row?.count ?? 1) <= limit;
}

// ---------- Status links ----------
// The private status token is derived (HMAC) from a server secret so administrators can
// include an artist's link in messages without the token ever being stored in plain form.

export async function statusToken(env: Env, artistId: string, version: number): Promise<string> {
  return base64url(await hmacBytes(env.STATUS_SECRET, `status:${artistId}:${version}`)).slice(0, 40);
}

export async function statusTokenHash(token: string): Promise<string> {
  return sha256Hex(`status-token:${token}`);
}

export async function statusUrl(env: Env, artistId: string, version: number): Promise<string> {
  return `${env.PUBLIC_BASE_URL}/s/${await statusToken(env, artistId, version)}`;
}

export const publicArtistUrl = (env: Env, eventId: string, slug: string) => `${env.PUBLIC_BASE_URL}/${eventId}/${slug}`;

// ---------- Artist records ----------

export interface ArtistRow {
  id: string;
  event_id: string;
  reg_number: string;
  contact_name: string;
  date_of_birth: string;
  age_at_event: number;
  is_group: number;
  email: string | null;
  mobile: string | null;
  facebook_contact: string;
  city: string;
  country: string;
  church: string | null;
  guardian_required: number;
  rules_accepted_at: string;
  copyright_confirmed_at: string;
  publish_consent_at: string;
  consent_version: string;
  announcements_opt_in: number;
  announcements_opt_in_at: string | null;
  status: string;
  status_message: string | null;
  contact_status: string;
  token_version: number;
  ip_hash: string | null;
  created_at: string;
  updated_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
  approved_at: string | null;
  // profile
  slug: string;
  stage_name: string;
  category: string;
  public_city: string | null;
  hide_city: number;
  bio: string;
  photo_key: string | null;
  og_key: string | null;
  video_platform: 'youtube' | 'facebook';
  video_url: string;
  video_id: string | null;
  video_title: string | null;
  video_status: 'unchecked' | 'ok' | 'broken';
  video_checked_at: string | null;
  pending_video_platform: string | null;
  pending_video_url: string | null;
  pending_video_id: string | null;
  pending_video_at: string | null;
  published: number;
}

const ARTIST_SELECT = `SELECT a.*, p.slug, p.stage_name, p.category, p.public_city, p.hide_city, p.bio, p.photo_key, p.og_key,
  p.video_platform, p.video_url, p.video_id, p.video_title, p.video_status, p.video_checked_at,
  p.pending_video_platform, p.pending_video_url, p.pending_video_id, p.pending_video_at, p.published
  FROM artists a JOIN artist_profiles p ON p.artist_id = a.id`;

export async function getArtist(db: D1Database, eventId: string, artistId: string): Promise<ArtistRow | null> {
  return db.prepare(`${ARTIST_SELECT} WHERE a.event_id = ? AND a.id = ?`).bind(eventId, artistId).first<ArtistRow>();
}

export async function getArtistByToken(db: D1Database, token: string): Promise<ArtistRow | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const h = await statusTokenHash(token);
  return db.prepare(`${ARTIST_SELECT} WHERE a.status_token_hash = ?`).bind(h).first<ArtistRow>();
}

export interface PublicArtist {
  artist_id: string;
  slug: string;
  stage_name: string;
  category: string;
  public_city: string | null;
  bio: string;
  photo_key: string | null;
  og_key: string | null;
  video_platform: 'youtube' | 'facebook';
  video_url: string;
  video_id: string | null;
  video_status: string;
  is_group: number;
}

/** Public data only: never selects private columns. */
const PUBLIC_SELECT = `SELECT p.artist_id, p.slug, p.stage_name, p.category,
  CASE WHEN p.hide_city = 1 THEN NULL ELSE p.public_city END AS public_city,
  p.bio, p.photo_key, p.og_key, p.video_platform, p.video_url, p.video_id, p.video_status, a.is_group
  FROM artist_profiles p JOIN artists a ON a.id = p.artist_id
  WHERE p.published = 1 AND a.status = 'approved'`;

export async function getPublicArtist(db: D1Database, eventId: string, slug: string): Promise<PublicArtist | null> {
  return db.prepare(`${PUBLIC_SELECT} AND p.event_id = ? AND p.slug = ?`).bind(eventId, slug).first<PublicArtist>();
}

export async function listPublicArtists(db: D1Database, eventId: string): Promise<PublicArtist[]> {
  const r = await db.prepare(`${PUBLIC_SELECT} AND p.event_id = ? ORDER BY p.stage_name COLLATE NOCASE`).bind(eventId).all<PublicArtist>();
  return r.results;
}

export async function getGuardians(db: D1Database, artistId: string) {
  const r = await db.prepare('SELECT * FROM guardians WHERE artist_id = ? ORDER BY id').bind(artistId).all<GuardianRow>();
  return r.results;
}

export interface GuardianRow {
  id: number;
  artist_id: string;
  event_id: string;
  minor_name: string;
  guardian_name: string;
  relationship: string;
  mobile: string;
  email: string | null;
  facebook_contact: string | null;
  consent_stated_at: string;
  verified_at: string | null;
  verified_by: string | null;
  verification_method: string | null;
  verification_note: string | null;
}

export async function getMembers(db: D1Database, artistId: string) {
  const r = await db
    .prepare('SELECT id, name, date_of_birth, age_at_event FROM group_members WHERE artist_id = ? ORDER BY id')
    .bind(artistId)
    .all<{ id: number; name: string; date_of_birth: string; age_at_event: number }>();
  return r.results;
}

/**
 * Duplicate-entry rules (one entry per artist or group per event). Withdrawn entries are ignored.
 *  - "stageName": another entry already uses this stage name (ignoring case, accents, spacing and punctuation).
 *  - "person": the same solo artist entered twice. Same person = same full name AND same date of birth AND
 *    same mobile number or email.
 * Deliberately allowed:
 *  - a solo artist may also enter (or perform in) a group: group entries never create "person" keys;
 *  - different people may share a mobile/email (family phone, church office), even twins born the same day,
 *    because their names differ.
 * The same rules are enforced twice: findDuplicate() gives a friendly message, and the UNIQUE registration_keys
 * table makes simultaneous submissions impossible to slip through.
 */
export type DuplicateKind = 'stageName' | 'person';

export interface DuplicateCandidate {
  stageName: string;
  isGroup: boolean;
  contactName: string;
  dob: string | null;
  mobile: string | null;
  email: string | null;
}

/** Stage-name comparison key. slugify falls back to "artist" for names with no Latin letters or digits; those compare literally. */
export function stageNameKey(s: string): string {
  const k = slugify(s);
  return k === 'artist' ? `raw:${s.trim().toLowerCase().replace(/\s+/g, ' ')}` : k;
}

/** Person-name comparison key: case, accents, spacing and punctuation ignored. */
export function personNameKey(s: string): string {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The unique keys an entry occupies. Identity values are stored only as salted HMACs. */
export async function registrationKeys(env: Env, c: DuplicateCandidate): Promise<{ kind: DuplicateKind; key: string }[]> {
  const keys: { kind: DuplicateKind; key: string }[] = [{ kind: 'stageName', key: `name:${stageNameKey(c.stageName)}` }];
  const who = personNameKey(c.contactName);
  if (!c.isGroup && c.dob && who) {
    if (c.mobile) keys.push({ kind: 'person', key: `person:${await hmacHex(env.HASH_SALT, `regkey|${who}|${c.dob}|m|${c.mobile}`)}` });
    if (c.email) keys.push({ kind: 'person', key: `person:${await hmacHex(env.HASH_SALT, `regkey|${who}|${c.dob}|e|${c.email.toLowerCase()}`)}` });
  }
  return keys;
}

/** Statements that (re)claim an entry's keys. Run them inside the same db.batch() as the write they protect. */
export function claimKeysStmts(db: D1Database, eventId: string, artistId: string, keys: { kind: DuplicateKind; key: string }[], at: string) {
  return [
    db.prepare('DELETE FROM registration_keys WHERE artist_id = ?').bind(artistId),
    ...keys.map((k) => db.prepare('INSERT INTO registration_keys (event_id, key, kind, artist_id, created_at) VALUES (?,?,?,?,?)').bind(eventId, k.key, k.kind, artistId, at)),
  ];
}

export function releaseKeysStmt(db: D1Database, artistId: string) {
  return db.prepare('DELETE FROM registration_keys WHERE artist_id = ?').bind(artistId);
}

/** True when a batch failed because another entry already holds one of the keys (a simultaneous duplicate). */
export function isKeyConflict(err: unknown): boolean {
  return /UNIQUE constraint failed: registration_keys/i.test(String((err as { message?: string })?.message ?? err));
}

/** After a key conflict: which rule was hit (stage name takes precedence in the message). */
export async function conflictKind(db: D1Database, eventId: string, keys: { kind: DuplicateKind; key: string }[], exceptArtistId: string | null): Promise<DuplicateKind> {
  const name = keys.find((k) => k.kind === 'stageName');
  if (name) {
    const held = await db.prepare('SELECT artist_id FROM registration_keys WHERE event_id = ? AND key = ?').bind(eventId, name.key).first<{ artist_id: string }>();
    if (held && held.artist_id !== exceptArtistId) return 'stageName';
  }
  return 'person';
}

/** Friendly pre-check (also covers entries created before the registration_keys table existed). */
export async function findDuplicate(db: D1Database, eventId: string, c: DuplicateCandidate, exceptArtistId: string | null = null): Promise<DuplicateKind | null> {
  const target = stageNameKey(c.stageName);
  const names = await db
    .prepare("SELECT p.stage_name FROM artist_profiles p JOIN artists a ON a.id = p.artist_id WHERE p.event_id = ? AND a.status != 'withdrawn' AND a.id != ?")
    .bind(eventId, exceptArtistId || '')
    .all<{ stage_name: string }>();
  if (names.results.some((r) => stageNameKey(r.stage_name) === target)) return 'stageName';
  const who = personNameKey(c.contactName);
  if (!c.isGroup && c.dob && who && (c.mobile || c.email)) {
    const same = await db
      .prepare(
        `SELECT contact_name FROM artists WHERE event_id = ? AND id != ? AND status != 'withdrawn' AND is_group = 0 AND date_of_birth = ?
           AND ((? IS NOT NULL AND mobile = ?) OR (? IS NOT NULL AND lower(email) = lower(?)))`,
      )
      .bind(eventId, exceptArtistId || '', c.dob, c.mobile, c.mobile, c.email, c.email)
      .all<{ contact_name: string }>();
    if (same.results.some((r) => personNameKey(r.contact_name) === who)) return 'person';
  }
  return null;
}

export async function takenSlugs(db: D1Database, eventId: string, base: string, exceptArtistId: string | null): Promise<Set<string>> {
  const r = await db
    .prepare("SELECT slug FROM artist_profiles WHERE event_id = ? AND (slug = ? OR slug LIKE ?) AND artist_id != ?")
    .bind(eventId, base, `${base}-%`, exceptArtistId || '')
    .all<{ slug: string }>();
  return new Set(r.results.map((x) => x.slug));
}
