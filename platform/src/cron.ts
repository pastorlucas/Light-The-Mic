// Hourly scheduled job: review reminders, daily YouTube link checks, housekeeping.
import type { Env } from './types.ts';
import { notifyList } from './lib/auth.ts';
import { getEvent, listEvents, type EventRec } from './lib/db.ts';
import { sendEmail } from './lib/email.ts';
import { checkYouTube } from './lib/external.ts';
import { formatLocal, iso, localDay, phaseAt } from './lib/time.ts';

async function alreadySent(env: Env, eventId: string, kind: string): Promise<boolean> {
  return !!(await env.DB.prepare('SELECT 1 FROM notifications WHERE event_id = ? AND kind = ? LIMIT 1').bind(eventId, kind).first());
}

async function pendingCount(env: Env, eventId: string): Promise<number> {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM artists WHERE event_id = ? AND status IN ('submitted','resubmitted')").bind(eventId).first<{ n: number }>();
  return r?.n || 0;
}

async function emailAdmins(env: Env, e: EventRec, kind: string, subject: string, text: string, now: number) {
  for (const to of await notifyList(env.DB, e.id)) await sendEmail(env, env.DB, { eventId: e.id, kind, to, subject, text }, now);
}

export async function runCron(env: Env, now: number): Promise<void> {
  for (const ev of await listEvents(env.DB)) {
    if (ev.status !== 'active') continue;
    const e = await getEvent(env.DB, ev.id);
    if (!e) continue;
    try {
      await eventCron(env, e, now);
    } catch (err) {
      console.error(`cron failed for ${e.id}`, err);
    }
  }
  // Housekeeping
  const old = iso(now - 7 * 86400000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM email_otps WHERE created_at < ?').bind(old),
    env.DB.prepare('DELETE FROM voter_sessions WHERE expires_at < ?').bind(iso(now)),
    env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(Math.floor(now / 1000) - 2 * 86400),
  ]);
}

async function eventCron(env: Env, e: EventRec, now: number): Promise<void> {
  const off = e.utc_offset_minutes;
  const localHour = new Date(now + off * 60000).getUTCHours();
  const day = localDay(now, off);
  const phase = phaseAt(e.status, e.config, now);
  const link = `${env.PUBLIC_BASE_URL}/admin/e/${e.id}?f=review`;

  // Daily 8 AM digest of applications awaiting review.
  if (localHour === 8 && (phase === 'registration' || phase === 'review')) {
    const kind = `digest:${day}`;
    const n = await pendingCount(env, e.id);
    if (n && !(await alreadySent(env, e.id, kind))) {
      await emailAdmins(env, e, kind, `[${e.short_name}] ${n} application(s) awaiting review`, `${n} application(s) are waiting for review.\n\n${link}\n\nRegistration closes ${formatLocal(e.config.registration_closes, off, e.config.timezone_label)}. Voting opens ${formatLocal(e.config.voting_opens, off, e.config.timezone_label)}.`, now);
    }
  }

  // Review-window reminders between registration close and voting open (e.g. Jan 11, 12 noon to 6 PM).
  const closes = Date.parse(e.config.registration_closes);
  const opens = Date.parse(e.config.voting_opens);
  if (now >= closes && now < opens) {
    const hoursLeft = Math.ceil((opens - now) / 3600000);
    const kind = `review-window:${day}:${localHour}`;
    const n = await pendingCount(env, e.id);
    if (n && !(await alreadySent(env, e.id, kind))) {
      await emailAdmins(env, e, kind, `[${e.short_name}] URGENT: ${n} application(s) must be reviewed in ${hoursLeft}h`, `Voting opens ${formatLocal(e.config.voting_opens, off, e.config.timezone_label)}. No contestant may join after voting begins.\n\n${n} application(s) still need a decision:\n${link}`, now);
    }
  }

  // Daily 3 AM YouTube availability check of approved and pending videos.
  if (localHour === 3) {
    const kind = `ytcheck:${day}`;
    if (!(await alreadySent(env, e.id, kind))) {
      const vids = await env.DB.prepare(
        `SELECT p.artist_id, p.video_url, p.stage_name, a.reg_number FROM artist_profiles p JOIN artists a ON a.id = p.artist_id
         WHERE p.event_id = ? AND p.video_platform = 'youtube' AND p.video_status != 'broken' AND a.status IN ('submitted','resubmitted','approved')`,
      ).bind(e.id).all<{ artist_id: string; video_url: string; stage_name: string; reg_number: string }>();
      const broken: string[] = [];
      for (const v of vids.results) {
        const r = await checkYouTube(v.video_url);
        if (r.status === 'unavailable') {
          await env.DB.prepare("UPDATE artist_profiles SET video_status = 'broken', video_checked_at = ? WHERE artist_id = ?").bind(iso(now), v.artist_id).run();
          broken.push(`${v.reg_number} ${v.stage_name}`);
        } else if (r.status === 'ok') {
          await env.DB.prepare("UPDATE artist_profiles SET video_status = 'ok', video_checked_at = ? WHERE artist_id = ? AND video_status = 'unchecked'").bind(iso(now), v.artist_id).run();
        }
      }
      // Record the run so it happens once per day even when there is nothing to report.
      await env.DB.prepare("INSERT INTO notifications (event_id, kind, to_address, subject, status, created_at) VALUES (?, ?, 'system', ?, 'skipped', ?)")
        .bind(e.id, kind, `YouTube check: ${vids.results.length} checked, ${broken.length} unavailable`, iso(now))
        .run();
      if (broken.length) {
        await emailAdmins(env, e, `ytbroken:${day}`, `[${e.short_name}] ${broken.length} video(s) became unavailable`, `These YouTube videos can no longer be found. Open each application, confirm, and request a replacement:\n\n${broken.join('\n')}\n\n${env.PUBLIC_BASE_URL}/admin/e/${e.id}?f=video`, now);
      }
    }
  }
}
