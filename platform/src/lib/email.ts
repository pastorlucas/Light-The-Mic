import type { D1Database, Env } from '../types.ts';
import { iso } from './time.ts';

export interface OutboundEmail {
  eventId: string | null;
  artistId?: string | null;
  kind: string;
  to: string;
  subject: string;
  text: string;
  /** Voter emails (one-time codes): do not record the subject or the address, only its domain. */
  sensitive?: boolean;
}

/**
 * Sends a transactional email through Resend when RESEND_API_KEY is configured.
 * Without a key the message is logged as "skipped" (and printed in development),
 * so every flow works locally without any external service.
 */
export async function sendEmail(env: Env, db: D1Database, m: OutboundEmail, now = Date.now()): Promise<'sent' | 'failed' | 'skipped'> {
  let status: 'sent' | 'failed' | 'skipped' = 'skipped';
  let providerId: string | null = null;
  let error: string | null = null;
  if (env.RESEND_API_KEY) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'User-Agent': 'LightTheMic/1.0' },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: [m.to], subject: m.subject, text: m.text }),
      });
      const j = (await r.json().catch(() => ({}))) as { id?: string };
      if (r.ok) {
        status = 'sent';
        providerId = j.id ?? null;
      } else {
        status = 'failed';
        // The provider's message can repeat the recipient's address.
        error = m.sensitive ? `HTTP ${r.status}` : JSON.stringify(j).slice(0, 500);
      }
    } catch (e) {
      status = 'failed';
      error = String(e).slice(0, 500);
    }
  } else if (env.ENVIRONMENT === 'development') {
    console.log(`\n[email:${m.kind}] to=${m.to}\nSubject: ${m.subject}\n${m.text}\n`);
  }
  await db
    .prepare(
      'INSERT INTO notifications (event_id, artist_id, kind, to_address, subject, status, provider_id, error, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    )
    .bind(m.eventId, m.artistId ?? null, m.kind, m.sensitive ? `*@${m.to.split('@').pop()}` : m.to, m.sensitive ? null : m.subject, status, providerId, error, iso(now))
    .run();
  return status;
}
