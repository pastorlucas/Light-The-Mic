// Public voting: verified email codes (default) and Facebook Login (when configured).
// Every vote is recorded server-side; one verified vote per voter per local calendar day.
import type { App, Env } from '../types.ts';
import { auditStmt, getEvent, rateLimit, type EventRec } from '../lib/db.ts';
import { hmacHex, randomDigits, randomId, randomToken, safeEqual, sha256Hex } from '../lib/crypto.ts';
import { sendEmail } from '../lib/email.ts';
import { verifyTurnstile } from '../lib/external.ts';
import { cfInfo, clientIp, cookie, getCookie, ipHash, json, readJson, redirect, sameOrigin } from '../lib/http.ts';
import { isEmail } from '../lib/registration.ts';
import { canVote, formatLocal, iso, localDay, nextLocalMidnight } from '../lib/time.ts';

const SESSION_COOKIE = 'ltm_vs';
const DEVICE_COOKIE = 'ltm_dev';
const SESSION_DAYS = 30;

// Hosting / VPN networks: votes from these are held for human review, not rejected.
export const DATACENTER_ASNS = new Set([
  16509, 14618, 8987, // Amazon
  15169, 396982, 19527, // Google Cloud
  8075, 8068, // Microsoft Azure
  14061, // DigitalOcean
  16276, // OVH
  24940, 213230, // Hetzner
  63949, // Linode/Akamai
  20473, // Vultr
  9009, // M247 (VPN hosting)
  60068, 212238, // Datacamp / CDN77 (VPN)
  136787, // TEFINCOM (NordVPN)
  45102, // Alibaba Cloud
  132203, // Tencent Cloud
  31898, // Oracle Cloud
]);

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com',
  'trashmail.com', 'sharklasers.com', 'getnada.com', 'dispostable.com', 'maildrop.cc', 'throwawaymail.com', 'fakeinbox.com', 'moakt.com',
]);

/** Canonical form of an email for one-person-one-identity: lower-case, strip +tags, Gmail dots. */
export function normalizeEmail(raw: string): string | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!isEmail(s)) return null;
  let [local, domain] = s.split('@');
  if (domain === 'googlemail.com') domain = 'gmail.com';
  local = local.split('+')[0];
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  if (!local) return null;
  return `${local}@${domain}`;
}

interface VoterRow {
  id: string;
  event_id: string;
  method: string;
  email_domain: string | null;
  blocked: number;
}

async function sessionVoter(app: App, eventId: string): Promise<VoterRow | null> {
  const tok = getCookie(app.req, SESSION_COOKIE);
  if (!tok || tok.length > 100) return null;
  const h = await sha256Hex(`vs:${tok}`);
  return app.env.DB.prepare(
    `SELECT v.id, v.event_id, v.method, v.email_domain, v.blocked FROM voter_sessions s JOIN voters v ON v.id = s.voter_id
     WHERE s.token_hash = ? AND s.event_id = ? AND s.expires_at > ?`,
  )
    .bind(h, eventId, iso(app.now))
    .first<VoterRow>();
}

async function startSession(app: App, eventId: string, voterId: string): Promise<string> {
  const tok = randomToken(32);
  const h = await sha256Hex(`vs:${tok}`);
  await app.env.DB.prepare('INSERT INTO voter_sessions (token_hash, voter_id, event_id, created_at, expires_at) VALUES (?,?,?,?,?)')
    .bind(h, voterId, eventId, iso(app.now), iso(app.now + SESSION_DAYS * 86400000))
    .run();
  return cookie(app.env, SESSION_COOKIE, tok, { maxAge: SESSION_DAYS * 86400 });
}

async function upsertVoter(env: Env, eventId: string, method: 'email' | 'facebook', identityHash: string, emailDomain: string | null, now: number): Promise<VoterRow> {
  const t = iso(now);
  await env.DB.prepare(
    `INSERT INTO voters (id, event_id, method, identity_hash, email_domain, created_at, last_seen_at) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(event_id, method, identity_hash) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
  )
    .bind(randomId(), eventId, method, identityHash, emailDomain, t, t)
    .run();
  return (await env.DB.prepare('SELECT id, event_id, method, email_domain, blocked FROM voters WHERE event_id = ? AND method = ? AND identity_hash = ?')
    .bind(eventId, method, identityHash)
    .first<VoterRow>()) as VoterRow;
}

async function votingEvent(app: App, eventId: string): Promise<EventRec | Response> {
  const e = await getEvent(app.env.DB, eventId);
  if (!e) return json({ error: 'Event not found.' }, 404);
  if (!canVote(e.status, e.config, app.now)) {
    return json({ error: `Voting is not open. Voting runs ${formatLocal(e.config.voting_opens, e.utc_offset_minutes, e.config.timezone_label)} – ${formatLocal(e.config.voting_closes, e.utc_offset_minutes, e.config.timezone_label)}.` }, 409);
  }
  return e;
}

// ---------- Email verification ----------

export async function emailStart(app: App, eventId: string): Promise<Response> {
  if (app.req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!sameOrigin(app.req)) return json({ error: 'Invalid request origin.' }, 403);
  const e = await votingEvent(app, eventId);
  if (e instanceof Response) return e;
  if (!e.config.email_voting_enabled) return json({ error: 'Email verification is not available.' }, 409);
  const body = await readJson<{ email?: string; turnstile?: string }>(app.req);
  const email = normalizeEmail(body?.email || '');
  if (!email) return json({ error: 'Please enter a valid email address.' }, 422);
  const domain = email.split('@')[1];
  const env = app.env;
  const ipH = await ipHash(env, app.req);
  if (!(await verifyTurnstile(env, body?.turnstile || '', clientIp(app.req)))) return json({ error: 'Please complete the security check.' }, 400);
  const emailHash = await hmacHex(env.HASH_SALT, `email:${email}`);
  if (!(await rateLimit(env.DB, `otp-email:${e.id}:${emailHash}`, 4, 3600, app.now))) return json({ error: 'Too many codes requested for this email. Please wait an hour.' }, 429);
  if (!(await rateLimit(env.DB, `otp-ip:${e.id}:${ipH}`, 60, 3600, app.now))) return json({ error: 'Too many requests from this connection. Please try again later.' }, 429);
  const code = randomDigits(6);
  const codeHash = await hmacHex(env.HASH_SALT, `otp:${emailHash}:${code}`);
  await env.DB.prepare('INSERT INTO email_otps (event_id, email_hash, code_hash, attempts, expires_at, ip_hash, created_at) VALUES (?,?,?,0,?,?,?)')
    .bind(e.id, emailHash, codeHash, iso(app.now + 10 * 60000), ipH, iso(app.now))
    .run();
  const status = await sendEmail(
    env,
    env.DB,
    {
      eventId: e.id,
      kind: 'vote_code',
      to: String(body?.email || '').trim(),
      subject: `${code} is your ${e.short_name} voting code`,
      text: `Your Light The Mic voting code is ${code}\n\nIt expires in 10 minutes. If you didn't request it, you can ignore this email.\n\n${e.name}`,
      sensitive: true,
    },
    app.now,
  );
  // 'skipped' means no email provider is configured: only development can continue (it shows the code on screen).
  if (status === 'failed' || (status === 'skipped' && env.ENVIRONMENT !== 'development')) return json({ error: "We couldn't send the email. Please check the address and try again." }, 502);
  const dev = env.ENVIRONMENT === 'development' && status === 'skipped' ? { devCode: code } : {};
  return json({ ok: true, domain, disposable: DISPOSABLE_DOMAINS.has(domain), ...dev });
}

export async function emailVerify(app: App, eventId: string): Promise<Response> {
  if (app.req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!sameOrigin(app.req)) return json({ error: 'Invalid request origin.' }, 403);
  const e = await votingEvent(app, eventId);
  if (e instanceof Response) return e;
  const body = await readJson<{ email?: string; code?: string }>(app.req);
  const email = normalizeEmail(body?.email || '');
  const code = String(body?.code || '').replace(/\D/g, '');
  if (!email || code.length !== 6) return json({ error: 'Please enter the 6-digit code from your email.' }, 422);
  const env = app.env;
  const emailHash = await hmacHex(env.HASH_SALT, `email:${email}`);
  const otp = await env.DB.prepare(
    'SELECT id, code_hash, attempts FROM email_otps WHERE event_id = ? AND email_hash = ? AND consumed_at IS NULL AND expires_at > ? ORDER BY id DESC LIMIT 1',
  )
    .bind(e.id, emailHash, iso(app.now))
    .first<{ id: number; code_hash: string; attempts: number }>();
  if (!otp) return json({ error: 'That code has expired. Please request a new one.' }, 410);
  if (otp.attempts >= 5) return json({ error: 'Too many wrong attempts. Please request a new code.' }, 429);
  const expected = await hmacHex(env.HASH_SALT, `otp:${emailHash}:${code}`);
  if (!safeEqual(expected, otp.code_hash)) {
    await env.DB.prepare('UPDATE email_otps SET attempts = attempts + 1 WHERE id = ?').bind(otp.id).run();
    return json({ error: 'That code is not correct. Please check and try again.' }, 422);
  }
  await env.DB.prepare('UPDATE email_otps SET consumed_at = ? WHERE id = ?').bind(iso(app.now), otp.id).run();
  const voter = await upsertVoter(env, e.id, 'email', emailHash, email.split('@')[1], app.now);
  const setCookie = await startSession(app, e.id, voter.id);
  return json({ ok: true }, 200, { 'Set-Cookie': setCookie });
}

// ---------- Facebook Login (OAuth code flow; works in Facebook's in-app browser) ----------

const FB_VERSION = 'v21.0';

export async function facebookStart(app: App): Promise<Response> {
  const env = app.env;
  const eventId = app.url.searchParams.get('event') || '';
  const back = app.url.searchParams.get('return') || `/${eventId}`;
  const e = await getEvent(env.DB, eventId);
  if (!e || !e.config.facebook_voting_enabled || !env.FACEBOOK_APP_ID || !env.FACEBOOK_APP_SECRET) return json({ error: 'Facebook Login is not available.' }, 404);
  const state = randomToken(18);
  const safeBack = back.startsWith('/') && !back.startsWith('//') ? back : `/${e.id}`;
  const params = new URLSearchParams({
    client_id: env.FACEBOOK_APP_ID,
    redirect_uri: `${env.PUBLIC_BASE_URL}/auth/facebook/callback`,
    state,
    response_type: 'code',
    scope: 'public_profile',
  });
  return redirect(`https://www.facebook.com/${FB_VERSION}/dialog/oauth?${params}`, 302, {
    'Set-Cookie': cookie(env, 'ltm_fbstate', `${state}|${e.id}|${safeBack}`, { maxAge: 600 }),
  });
}

export async function facebookCallback(app: App): Promise<Response> {
  const env = app.env;
  const raw = getCookie(app.req, 'ltm_fbstate') || '';
  const [state, eventId, back] = raw.split('|');
  const clear = cookie(env, 'ltm_fbstate', '', { maxAge: 0 });
  if (!state || app.url.searchParams.get('state') !== state) return redirect(`/${eventId || env.DEFAULT_EVENT_ID}?fb=error`, 302, { 'Set-Cookie': clear });
  const code = app.url.searchParams.get('code');
  const e = await getEvent(env.DB, eventId);
  if (!code || !e || !e.config.facebook_voting_enabled || !env.FACEBOOK_APP_ID || !env.FACEBOOK_APP_SECRET) return redirect(`${back || '/'}?fb=cancelled`, 302, { 'Set-Cookie': clear });
  try {
    const tokenRes = await fetch(
      `https://graph.facebook.com/${FB_VERSION}/oauth/access_token?${new URLSearchParams({
        client_id: env.FACEBOOK_APP_ID,
        client_secret: env.FACEBOOK_APP_SECRET,
        redirect_uri: `${env.PUBLIC_BASE_URL}/auth/facebook/callback`,
        code,
      })}`,
    );
    const tok = (await tokenRes.json()) as { access_token?: string };
    if (!tok.access_token) throw new Error('no token');
    const proof = await hmacHex(env.FACEBOOK_APP_SECRET, tok.access_token);
    const meRes = await fetch(`https://graph.facebook.com/${FB_VERSION}/me?fields=id&access_token=${encodeURIComponent(tok.access_token)}&appsecret_proof=${proof}`);
    const me = (await meRes.json()) as { id?: string };
    if (!me.id) throw new Error('no id');
    const identity = await hmacHex(env.HASH_SALT, `fb:${me.id}`);
    const voter = await upsertVoter(env, e.id, 'facebook', identity, null, app.now);
    const session = await startSession(app, e.id, voter.id);
    const headers = new Headers({ Location: `${back}?fb=ok`, 'Cache-Control': 'no-store' });
    headers.append('Set-Cookie', session);
    headers.append('Set-Cookie', clear);
    return new Response(null, { status: 302, headers });
  } catch {
    return redirect(`${back}?fb=error`, 302, { 'Set-Cookie': clear });
  }
}

// ---------- Voter status and voting ----------

export async function voterMe(app: App, eventId: string): Promise<Response> {
  const e = await getEvent(app.env.DB, eventId);
  if (!e) return json({ error: 'Event not found.' }, 404);
  const headers: Record<string, string> = {};
  if (!getCookie(app.req, DEVICE_COOKIE)) headers['Set-Cookie'] = cookie(app.env, DEVICE_COOKIE, randomToken(16), { maxAge: 400 * 86400 });
  const voter = await sessionVoter(app, e.id);
  const day = localDay(app.now, e.utc_offset_minutes);
  if (!voter) return json({ verified: false, day, open: canVote(e.status, e.config, app.now) }, 200, headers);
  const today = await app.env.DB.prepare(
    `SELECT p.stage_name, p.slug FROM votes v JOIN artist_profiles p ON p.artist_id = v.artist_id WHERE v.event_id = ? AND v.voter_id = ? AND v.vote_day = ?`,
  )
    .bind(e.id, voter.id, day)
    .first<{ stage_name: string; slug: string }>();
  return json(
    {
      verified: true,
      method: voter.method,
      day,
      open: canVote(e.status, e.config, app.now),
      votedToday: today ? { stageName: today.stage_name, slug: today.slug } : null,
      nextVoteAt: iso(nextLocalMidnight(app.now, e.utc_offset_minutes)),
    },
    200,
    headers,
  );
}

export async function voterLogout(app: App, eventId: string): Promise<Response> {
  if (!sameOrigin(app.req)) return json({ error: 'Invalid request origin.' }, 403);
  const tok = getCookie(app.req, SESSION_COOKIE);
  if (tok) await app.env.DB.prepare('DELETE FROM voter_sessions WHERE token_hash = ? AND event_id = ?').bind(await sha256Hex(`vs:${tok}`), eventId).run();
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(app.env, SESSION_COOKIE, '', { maxAge: 0 }) });
}

export async function castVote(app: App, eventId: string): Promise<Response> {
  const { req, env, now } = app;
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!sameOrigin(req)) return json({ error: 'Invalid request origin.' }, 403);
  const e = await votingEvent(app, eventId);
  if (e instanceof Response) return e;
  const voter = await sessionVoter(app, e.id);
  if (!voter) return json({ error: 'Please verify before voting.', needsVerification: true }, 401);
  if (voter.blocked) return json({ error: 'This voter account has been suspended. Please contact us on Facebook.' }, 403);
  const body = await readJson<{ slug?: string; turnstile?: string }>(req);
  const slug = String(body?.slug || '');
  if (!(await verifyTurnstile(env, body?.turnstile || '', clientIp(req)))) return json({ error: 'Please complete the security check.' }, 400);
  const artist = await env.DB.prepare(
    "SELECT p.artist_id, p.stage_name FROM artist_profiles p JOIN artists a ON a.id = p.artist_id WHERE p.event_id = ? AND p.slug = ? AND p.published = 1 AND a.status = 'approved'",
  )
    .bind(e.id, slug)
    .first<{ artist_id: string; stage_name: string }>();
  if (!artist) return json({ error: 'This artist is not available for voting.' }, 404);

  const ipH = await ipHash(env, req);
  // Hard cap per network per hour to stop floods (mobile carriers share IPs, so this is generous).
  if (!(await rateLimit(env.DB, `vote-ip:${e.id}:${ipH}`, 600, 3600, now))) return json({ error: 'Too many votes from this connection. Please try again later.' }, 429);

  const deviceRaw = getCookie(req, DEVICE_COOKIE);
  const deviceHash = deviceRaw ? (await hmacHex(env.HASH_SALT, `dev:${deviceRaw}`)).slice(0, 32) : null;
  const { asn, country } = cfInfo(req);
  const day = localDay(now, e.utc_offset_minutes);
  const c = e.config;

  const flags: string[] = [];
  if (asn !== null && DATACENTER_ASNS.has(asn)) flags.push('datacenter_network');
  if (voter.email_domain && DISPOSABLE_DOMAINS.has(voter.email_domain)) flags.push('disposable_email');
  if (!deviceHash) flags.push('no_device_cookie');
  const ipCount = await env.DB.prepare('SELECT COUNT(*) AS n FROM votes WHERE event_id = ? AND ip_hash = ? AND created_at > ?')
    .bind(e.id, ipH, iso(now - 3600000))
    .first<{ n: number }>();
  if ((ipCount?.n || 0) >= c.ip_votes_per_hour_flag) flags.push('network_burst');
  if (deviceHash) {
    const dv = await env.DB.prepare('SELECT COUNT(DISTINCT voter_id) AS n FROM votes WHERE event_id = ? AND device_hash = ? AND voter_id != ?')
      .bind(e.id, deviceHash, voter.id)
      .first<{ n: number }>();
    if ((dv?.n || 0) >= c.device_voters_flag - 1) flags.push('shared_device');
  }
  const status = flags.length ? 'pending_review' : 'counted';

  const inserted = await env.DB.prepare(
    `INSERT INTO votes (event_id, artist_id, voter_id, vote_day, status, ip_hash, asn, country, device_hash, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(event_id, voter_id, vote_day) DO NOTHING RETURNING id`,
  )
    .bind(e.id, artist.artist_id, voter.id, day, status, ipH, asn, country, deviceHash, iso(now))
    .first<{ id: number }>();
  const nextVoteAt = iso(nextLocalMidnight(now, e.utc_offset_minutes));
  if (!inserted) {
    const prev = await env.DB.prepare('SELECT p.stage_name FROM votes v JOIN artist_profiles p ON p.artist_id = v.artist_id WHERE v.event_id = ? AND v.voter_id = ? AND v.vote_day = ?')
      .bind(e.id, voter.id, day)
      .first<{ stage_name: string }>();
    return json({ error: `You already voted today${prev ? ` for ${prev.stage_name}` : ''}. You can vote again after midnight ${c.timezone_label}.`, alreadyVoted: true, nextVoteAt }, 409);
  }
  if (flags.length) {
    await env.DB.batch(
      flags.map((f) => env.DB.prepare('INSERT INTO vote_flags (vote_id, event_id, reason, created_at) VALUES (?,?,?,?)').bind(inserted.id, e.id, f, iso(now))),
    );
  }
  return json({ ok: true, stageName: artist.stage_name, nextVoteAt, message: `Thank you! Your vote for ${artist.stage_name} has been received. You can vote again after midnight ${c.timezone_label}.` });
}

/** Used by the admin dashboard. */
export async function blockVoterStmt(env: Env, voterId: string, reason: string, actor: string, eventId: string, now: number) {
  return [
    env.DB.prepare('UPDATE voters SET blocked = 1, blocked_reason = ? WHERE id = ? AND event_id = ?').bind(reason, voterId, eventId),
    env.DB.prepare("UPDATE votes SET status = 'invalidated', reviewed_by = ?, reviewed_at = ? WHERE voter_id = ? AND event_id = ? AND status != 'invalidated'").bind(actor, iso(now), voterId, eventId),
    auditStmt(env.DB, { eventId, actor, action: 'voter.block', entity: 'voter', entityId: voterId, detail: { reason } }, now),
  ];
}
