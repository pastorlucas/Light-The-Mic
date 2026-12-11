import type { Env } from '../types.ts';
import { notifyList } from './auth.ts';
import { finalistCount } from './config.ts';
import { getGuardians, publicArtistUrl, statusUrl, type ArtistRow, type EventRec } from './db.ts';
import { sendEmail } from './email.ts';
import { renderMessage, type Audience, type MessageContext, type MessageKind } from './messages.ts';
import { firstName } from './registration.ts';
import { formatLocal } from './time.ts';

export async function messageContext(env: Env, e: EventRec, a: ArtistRow, extra: Partial<MessageContext> = {}): Promise<MessageContext> {
  const off = e.zone;
  const tz = e.config.timezone_label;
  return {
    eventName: e.name,
    eventDateLine: formatLocal(e.starts_at, off, tz),
    venue: e.venue,
    regNumber: a.reg_number,
    stageName: a.stage_name,
    firstName: firstName(a.contact_name),
    statusUrl: await statusUrl(env, a.id, a.token_version),
    voteUrl: publicArtistUrl(env, e.id, a.slug),
    votingOpensLine: formatLocal(e.config.voting_opens, off, tz),
    votingClosesLine: formatLocal(e.config.voting_closes, off, tz),
    correctionDeadlineLine: formatLocal(e.config.correction_closes, off, tz),
    message: a.status_message || '',
    guardianName: '',
    minorName: a.contact_name,
    messengerUrl: e.config.messenger_url,
    facebookPageUrl: e.config.facebook_page_url,
    finalistCount: finalistCount(e.config),
    ...extra,
  };
}

/**
 * Emails an artist (if they gave an address) and, for under-18 participants, every guardian
 * who gave an address. Messenger remains the preferred channel; this is the automatic supplement.
 */
export async function notifyArtist(env: Env, e: EventRec, a: ArtistRow, kind: MessageKind, now: number, extra: Partial<MessageContext> = {}): Promise<void> {
  const ctx = await messageContext(env, e, a, extra);
  if (a.email) {
    const m = renderMessage(kind, 'artist', ctx);
    await sendEmail(env, env.DB, { eventId: e.id, artistId: a.id, kind, to: a.email, subject: m.subject, text: m.body }, now);
  }
  if (a.guardian_required) {
    for (const g of await getGuardians(env.DB, a.id)) {
      if (!g.email) continue;
      const gkind: MessageKind = kind === 'received' ? 'guardian_verify' : kind;
      const m = renderMessage(gkind, 'guardian' as Audience, { ...ctx, guardianName: g.guardian_name, minorName: g.minor_name });
      await sendEmail(env, env.DB, { eventId: e.id, artistId: a.id, kind: `${gkind}:guardian`, to: g.email, subject: m.subject, text: m.body }, now);
    }
  }
}

/** Alerts event administrators that an application needs review. */
export async function notifyAdmins(env: Env, e: EventRec, a: ArtistRow, what: 'new' | 'resubmitted' | 'video_replaced', now: number): Promise<void> {
  const recipients = await notifyList(env.DB, e.id);
  const label = what === 'new' ? 'New application' : what === 'resubmitted' ? 'Corrected application' : 'Replacement video';
  const link = `${env.PUBLIC_BASE_URL}/admin/e/${e.id}/a/${a.id}`;
  const body =
    `${label} for ${e.name}\n\n` +
    `Registration: ${a.reg_number}\nArtist: ${a.stage_name}\nCategory: ${a.category}\n` +
    `${a.guardian_required ? 'UNDER 18: guardian verification required before approval.\n' : ''}` +
    `\nReview it here:\n${link}\n`;
  for (const to of recipients) {
    await sendEmail(env, env.DB, { eventId: e.id, artistId: a.id, kind: `admin_${what}`, to, subject: `[${e.short_name}] ${label}: ${a.reg_number} ${a.stage_name}`, text: body }, now);
  }
}
