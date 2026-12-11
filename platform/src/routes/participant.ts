// Artist registration, confirmation/status page, corrections, video replacement, preferences.
import type { App } from '../types.ts';
import {
  auditStmt,
  claimKeysStmts,
  conflictKind,
  findDuplicate,
  isKeyConflict,
  registrationKeys,
  releaseKeysStmt,
  type DuplicateKind,
  getArtistByToken,
  getEvent,
  getGuardians,
  publicArtistUrl,
  rateLimit,
  statusToken,
  statusTokenHash,
  takenSlugs,
  totalPrizes,
  type EventRec,
} from '../lib/db.ts';
import { randomId, randomToken } from '../lib/crypto.ts';
import { checkYouTube, sniffPhoto, verifyTurnstile } from '../lib/external.ts';
import { html, page, raw } from '../lib/html.ts';
import { clientIp, corsFor, htmlResponse, ipHash, json, sameOrigin } from '../lib/http.ts';
import { formatRegNumber, slugify, uniqueSlugFrom } from '../lib/ids.ts';
import { introMessage } from '../lib/messages.ts';
import { notifyAdmins, notifyArtist } from '../lib/notify.ts';
import { inputFromFields, validateCorrection, validateRegistration } from '../lib/registration.ts';
import { setupProblems } from '../lib/setup.ts';
import { canArtistCorrect, canRegister, canReplaceVideo, formatLocal, formatShort, iso, phaseAt } from '../lib/time.ts';
import { followButtons, phaseNotice, STATUS_LABELS } from '../lib/ui.ts';
import { parseVideoUrl, isVideoLink } from '../lib/links.ts';
import { notFoundPage } from './public.ts';

// ---------- Public event JSON (used by the static recruitment page on lightthemic.com) ----------

export async function eventPublicJson(app: App, eventId: string): Promise<Response> {
  const cors = corsFor(app.req, app.env);
  if (app.req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
  const e = await getEvent(app.env.DB, eventId);
  if (!e || e.status === 'draft') return json({ error: 'Not found' }, 404, cors);
  const c = e.config;
  return json(
    {
      id: e.id,
      name: e.name,
      venue: e.venue,
      startsAt: e.starts_at,
      phase: phaseAt(e.status, c, app.now),
      registrationCloses: c.registration_closes,
      votingOpens: c.voting_opens,
      votingCloses: c.voting_closes,
      prizes: e.prizes,
      totalPrizes: totalPrizes(e),
      facebookPageUrl: c.facebook_page_url,
      messengerUrl: c.messenger_url,
      city: e.city,
      country: e.country,
      timezone: e.timezone,
      timezoneLabel: c.timezone_label,
      rulesUrl: `${app.env.PUBLIC_BASE_URL}/${e.id}/rules`,
      registerUrl: `${app.env.PUBLIC_BASE_URL}/${e.id}/register`,
      artistsUrl: `${app.env.PUBLIC_BASE_URL}/${e.id}`,
    },
    200,
    { ...cors, 'Cache-Control': 'public, max-age=120' },
  );
}

// ---------- Registration ----------

export const REGISTRATIONS_PER_IP_PER_HOUR = 100;

const DUPLICATE_MESSAGES = {
  stageName: {
    error: 'An entry with this stage name is already registered.',
    fields: { stageName: 'This stage name is already registered for this competition. If this is your entry, use the private status link from your confirmation page, or message us on Facebook.' },
  },
  person: {
    error: 'You already have a registration for this competition.',
    fields: { mobile: 'You already have a solo registration (same name, date of birth and mobile number or email). Each artist may enter once as a solo artist; you may also be part of a group entry. Use your private status link to update it, or message us on Facebook.' },
  },
} as const;

function duplicateResponse(kind: DuplicateKind): Response {
  return json({ error: DUPLICATE_MESSAGES[kind].error, duplicate: kind, fields: DUPLICATE_MESSAGES[kind].fields }, 409);
}

export async function registerApi(app: App, eventId: string): Promise<Response> {
  const { req, env, now } = app;
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!sameOrigin(req)) return json({ error: 'Invalid request origin.' }, 403);
  const e = await getEvent(env.DB, eventId);
  if (!e) return json({ error: 'Event not found.' }, 404);
  if (!canRegister(e.status, e.config, now)) return json({ error: 'Registration is closed.' }, 409);
  // Artists accept the rules and dates when they register, so an unfinished event never takes entries.
  if (setupProblems(e).length) return json({ error: 'Registration is not open yet.' }, 409);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: 'The form could not be read. Please try again.' }, 400);
  }
  const get = (k: string) => {
    const v = form.get(k);
    return typeof v === 'string' ? v : '';
  };
  const ipH = await ipHash(env, req);
  // Honeypot: bots fill hidden fields. Pretend success without storing anything.
  if (get('website').trim()) return json({ ok: true, regNumber: 'RECEIVED', statusUrl: `/${e.id}` });
  // 100 per hour per connection: high enough for a church or school registering a whole youth group on one
  // Wi-Fi or mobile network. Bots are stopped by Turnstile and the honeypot; duplicates by findDuplicate().
  if (!(await rateLimit(env.DB, `reg:${e.id}:${ipH}`, REGISTRATIONS_PER_IP_PER_HOUR, 3600, now))) {
    return json({ error: 'Too many registrations from this connection. Please try again in an hour.' }, 429);
  }
  if (!(await verifyTurnstile(env, get('cf-turnstile-response'), clientIp(req)))) {
    return json({ error: 'Please complete the security check and try again.' }, 400);
  }

  const input = inputFromFields(get, get('members'));
  const v = validateRegistration(input, e.config, 'full');
  const photo = await sniffPhoto(form.get('photo'), true);
  const errors = { ...v.errors };
  if (photo && 'error' in photo) errors.photo = photo.error;
  if (Object.keys(errors).length || !v.data || !photo || 'error' in photo) {
    return json({ error: 'Please check the highlighted fields.', fields: errors }, 422);
  }
  const d = v.data;

  const candidate = { stageName: d.stageName, isGroup: d.isGroup, contactName: d.contactName, dob: d.dob, mobile: d.mobile, email: d.email };
  const dup = await findDuplicate(env.DB, e.id, candidate);
  if (dup) return duplicateResponse(dup);
  const keys = await registrationKeys(env, candidate);

  let videoStatus: 'unchecked' | 'ok' = 'unchecked';
  let videoTitle: string | null = null;
  if (d.video.platform === 'youtube') {
    const yt = await checkYouTube(d.video.canonical);
    if (yt.status === 'unavailable') {
      return json(
        { error: 'Please check the highlighted fields.', fields: { videoUrl: "We couldn't find that YouTube video. Make sure it is Public or Unlisted (not Private) and the link is complete." } },
        422,
      );
    }
    if (yt.status === 'ok') {
      videoStatus = 'ok';
      videoTitle = yt.title || null;
    }
  }

  const seq = await env.DB.prepare('UPDATE events SET reg_seq = reg_seq + 1, updated_at = ? WHERE id = ? RETURNING reg_seq')
    .bind(iso(now), e.id)
    .first<{ reg_seq: number }>();
  if (!seq) return json({ error: 'Registration failed. Please try again.' }, 500);
  const regNumber = formatRegNumber(e.id_prefix, seq.reg_seq);
  const artistId = randomId();
  const token = await statusToken(env, artistId, 1);
  const tokenHash = await statusTokenHash(token);
  const photoKey = `photos/${e.id}/${artistId}/${randomToken(9)}.${photo.ext}`;
  await env.MEDIA.put(photoKey, photo.bytes, { httpMetadata: { contentType: photo.type } });
  const base = slugify(d.stageName);
  const slug = uniqueSlugFrom(base, await takenSlugs(env.DB, e.id, base, null));
  const t = iso(now);
  const db = env.DB;

  const stmts = [
    db.prepare(
      `INSERT INTO artists (id, event_id, reg_number, contact_name, date_of_birth, age_at_event, is_group, email, mobile, facebook_contact, city, country, church,
        guardian_required, rules_accepted_at, copyright_confirmed_at, publish_consent_at, consent_version, announcements_opt_in, announcements_opt_in_at,
        status, contact_status, token_version, status_token_hash, ip_hash, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'submitted','not_contacted',1,?,?,?,?)`,
    ).bind(
      artistId, e.id, regNumber, d.contactName, d.dob, d.age, d.isGroup ? 1 : 0, d.email, d.mobile, d.facebookContact, d.city, d.country, d.church,
      d.guardianRequired ? 1 : 0, t, t, t, e.config.consent_version, d.announcementsOptIn ? 1 : 0, d.announcementsOptIn ? t : null,
      tokenHash, ipH, t, t,
    ),
    // Claimed right after the artist row (foreign key) and before anything else, in the same atomic batch:
    // if a simultaneous submission already holds a key, the whole registration is rolled back.
    ...claimKeysStmts(db, e.id, artistId, keys, t),
    db.prepare(
      `INSERT INTO artist_profiles (artist_id, event_id, slug, stage_name, category, public_city, bio, photo_key, video_platform, video_url, video_id, video_title, video_status, video_checked_at, published)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`,
    ).bind(artistId, e.id, slug, d.stageName, d.category, d.city, d.bio, photoKey, d.video.platform, d.video.canonical, d.video.id, videoTitle, videoStatus, videoStatus === 'ok' ? t : null),
    ...d.members.map((m) =>
      db.prepare('INSERT INTO group_members (artist_id, event_id, name, date_of_birth, age_at_event, created_at) VALUES (?,?,?,?,?,?)').bind(artistId, e.id, m.name, m.dob, m.age, t),
    ),
    ...d.guardians.map((g) =>
      db
        .prepare(
          'INSERT INTO guardians (artist_id, event_id, minor_name, guardian_name, relationship, mobile, email, facebook_contact, consent_stated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        )
        .bind(artistId, e.id, g.minorName, g.name, g.relationship, g.mobile, g.email, g.facebook, t, t),
    ),
    db.prepare('INSERT INTO review_events (artist_id, event_id, from_status, to_status, message, actor, created_at) VALUES (?,?,NULL,?,NULL,?,?)').bind(artistId, e.id, 'submitted', 'artist', t),
    auditStmt(db, { eventId: e.id, actor: 'artist', action: 'artist.register', entity: 'artist', entityId: artistId, detail: { regNumber }, ipHash: ipH }, now),
  ];
  try {
    await db.batch(stmts);
  } catch (err) {
    await env.MEDIA.delete(photoKey).catch(() => {});
    if (isKeyConflict(err)) return duplicateResponse(await conflictKind(db, e.id, keys, null));
    throw err;
  }

  const artist = await getArtistByToken(db, token);
  if (artist) {
    app.ctx.waitUntil(
      (async () => {
        await notifyArtist(env, e, artist, 'received', now);
        await notifyAdmins(env, e, artist, 'new', now);
      })().catch((err) => console.error('notify failed', err)),
    );
  }
  return json({ ok: true, regNumber, statusUrl: `/s/${token}?welcome=1` });
}

// ---------- Status / confirmation page ----------

export async function statusPage(app: App, token: string): Promise<Response> {
  const a = await getArtistByToken(app.env.DB, token);
  if (!a) return notFoundPage('This status link is not valid. Please check that you copied the whole link.');
  const e = await getEvent(app.env.DB, a.event_id);
  if (!e) return notFoundPage();
  const env = app.env;
  const c = e.config;
  const off = e.zone;
  const welcome = app.url.searchParams.get('welcome') === '1';
  const statusLink = `${env.PUBLIC_BASE_URL}/s/${token}`;
  const intro = introMessage(e.name, a.reg_number, a.stage_name);
  const guardians = a.guardian_required ? await getGuardians(env.DB, a.id) : [];
  const guardianPending = guardians.some((g) => !g.verified_at);
  const correctable = a.status === 'needs_correction' && canArtistCorrect(e.status, c, app.now);
  const videoReplaceable = a.video_status === 'broken' && !a.pending_video_url && ['submitted', 'resubmitted', 'approved', 'needs_correction'].includes(a.status) && canReplaceVideo(e.status, c, app.now);
  const notice = app.url.searchParams.get('updated') === '1' ? html`<div class="notice success"><strong>Thank you!</strong> Your update was sent to our team for review.</div>` : '';

  const statusExplain: Record<string, string> = {
    submitted: 'Our ministry team will personally review your application and video. We will contact you on Messenger.',
    resubmitted: 'Thank you for the update. Our team will review it again soon.',
    needs_correction: 'Please read the note below and update your application.',
    approved: 'Congratulations! Your public voting page is live. Share it everywhere.',
    rejected: 'Thank you for applying. Unfortunately your application was not approved for this competition.',
    withdrawn: 'This application has been withdrawn.',
  };

  const options = c.categories.map((x) => html`<option${x === a.category ? raw(' selected') : ''}>${x}</option>`);
  const correctionForm = correctable
    ? html`<section class="form-section">
  <h2>Update your application</h2>
  <p class="hint">Corrections close ${formatLocal(c.correction_closes, off, c.timezone_label)}.</p>
  <form action="/api/s/${token}/update" method="post" enctype="multipart/form-data" novalidate data-ajax-form>
    <input type="hidden" name="mode" value="correction">
    <div class="field"><label for="stageName">Artist or group name</label><input id="stageName" name="stageName" value="${a.stage_name}" required><small data-error-for="stageName"></small></div>
    <div class="field"><label for="category">Category</label><select id="category" name="category">${options}</select><small data-error-for="category"></small></div>
    <div class="field"><label for="videoUrl">Performance video link</label><input id="videoUrl" name="videoUrl" type="url" value="${a.video_url}" required><small data-error-for="videoUrl"></small></div>
    <div class="field"><label for="bio">Biography or testimony</label><textarea id="bio" name="bio" required>${a.bio}</textarea><small data-error-for="bio"></small></div>
    <div class="field"><label for="city">City / municipality</label><input id="city" name="city" value="${a.city}" required><small data-error-for="city"></small></div>
    <div class="field"><label for="facebookContact">Facebook / Messenger</label><input id="facebookContact" name="facebookContact" value="${a.facebook_contact}" required><small data-error-for="facebookContact"></small></div>
    <div class="field"><label for="mobile">Mobile</label><input id="mobile" name="mobile" type="tel" value="${a.mobile || ''}"><small data-error-for="mobile"></small></div>
    <div class="field"><label for="email">Email <span class="optional">(optional)</span></label><input id="email" name="email" type="email" value="${a.email || ''}"><small data-error-for="email"></small></div>
    <div class="field"><label for="photo">Replace photo <span class="optional">(optional)</span></label><input id="photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp"><small data-error-for="photo"></small><img class="photo-preview" data-photo-preview alt="" hidden></div>
    <button class="btn btn-primary" type="submit" data-submit>Send my corrections</button>
    <p class="form-status" data-form-status role="status" aria-live="polite" tabindex="-1"></p>
  </form>
</section>`
    : '';

  const videoForm = videoReplaceable
    ? html`<section class="form-section">
  <h2>Send a new video link</h2>
  <p class="hint">Your current video is unavailable. YouTube: Public or Unlisted. Facebook: Public. Maximum ${c.video_max_minutes} minutes.</p>
  <form action="/api/s/${token}/update" method="post" enctype="multipart/form-data" novalidate data-ajax-form>
    <input type="hidden" name="mode" value="video">
    <div class="field"><label for="videoUrl2">New video link</label><input id="videoUrl2" name="videoUrl" type="url" required><small data-error-for="videoUrl"></small></div>
    <label class="check-row"><input type="checkbox" name="copyrightConfirmed" required><span>I have the copyright and publication permissions for this video.</span></label>
    <small data-error-for="copyrightConfirmed"></small>
    <button class="btn btn-primary" type="submit" data-submit>Send new video link</button>
    <p class="form-status" data-form-status role="status" aria-live="polite" tabindex="-1"></p>
  </form>
</section>`
    : '';

  const body = html`<main class="wrap section narrow">
${welcome ? html`<div class="notice success big"><strong>REGISTRATION RECEIVED!</strong><span>Thank you for registering for ${e.name}.</span></div>` : ''}
${notice}
<section class="reg-card">
  <p class="eyebrow">Registration number</p>
  <p class="reg-number" data-reg-number>${a.reg_number}</p>
  <p class="muted small">Please take a screenshot of this page.</p>
  <dl class="facts">
    <div><dt>Artist</dt><dd>${a.stage_name}</dd></div>
    <div><dt>Status</dt><dd class="status-pill status-${a.status}">${STATUS_LABELS[a.status] || a.status}</dd></div>
  </dl>
  <p>${statusExplain[a.status] || ''}</p>
  ${a.status_message && (a.status === 'needs_correction' || a.status === 'rejected') ? html`<div class="notice warn"><strong>Message from our team</strong><p class="pre">${a.status_message}</p></div>` : ''}
  ${guardianPending && a.status !== 'rejected' && a.status !== 'withdrawn' ? html`<div class="notice"><strong>Parent/guardian consent</strong><p>Our team will contact your parent/guardian to confirm consent before your application can be approved.</p></div>` : ''}
  ${a.pending_video_url ? html`<div class="notice"><strong>New video received</strong><p>Our team will review your replacement video soon.</p></div>` : ''}
  ${a.video_status === 'broken' && !a.pending_video_url ? html`<div class="notice warn"><strong>Your video is unavailable</strong><p>Please send a new video link below.</p></div>` : ''}
</section>

<section class="reg-card">
  <h2>Your private status link</h2>
  <p class="muted small">Bookmark or save this link. Use it to check your status and update your application. Don't share it publicly.</p>
  <div class="copy-row"><input readonly value="${statusLink}" id="status-link" aria-label="Your private status link"><button class="btn btn-outline" type="button" data-copy="#status-link">Copy</button></div>
</section>

<section class="reg-card">
  <h2>Connect with us on Facebook</h2>
  <p>We communicate with artists mainly through <strong>Facebook Messenger</strong>. Please send us this introduction so we can find your application quickly:</p>
  <div class="copy-block"><textarea readonly id="intro-message" rows="3" aria-label="Introduction message">${intro}</textarea><button class="btn btn-outline" type="button" data-copy="#intro-message">Copy message</button></div>
  ${followButtons(c)}
  ${!c.facebook_page_url && !c.messenger_url ? html`<p class="muted small">Our official Facebook and Messenger links will appear here shortly.</p>` : ''}
  <p class="muted small">Following our page is encouraged but is not required to take part in the competition.</p>
</section>

${a.status === 'approved'
    ? html`<section class="reg-card">
  <h2>Your voting page</h2>
  <p><a class="btn btn-primary" href="${publicArtistUrl(env, e.id, a.slug)}">Open my voting page, QR code &amp; posters</a></p>
  <p class="muted small">Voting: ${formatShort(c.voting_opens, off)} – ${formatShort(c.voting_closes, off)} ${c.timezone_label}. Share your page so supporters can vote every day.</p>
</section>`
    : ''}

${correctionForm}
${videoForm}

<section class="reg-card">
  <h2>Your application</h2>
  <div class="app-summary">
    <img src="/media/photo/${a.id}?t=${token}" alt="Your photo" class="summary-photo">
    <div><p><strong>${a.stage_name}</strong><br>${a.category}</p><p><a href="${a.video_url}" target="_blank" rel="noopener">Your performance video ↗</a></p></div>
  </div>
  <form action="/api/s/${token}/preferences" method="post" class="pref-form" data-ajax-form>
    <label class="check-row"><input type="checkbox" name="announcementsOptIn"${a.announcements_opt_in ? raw(' checked') : ''}><span>Send me future Light The Mic ministry announcements (optional).</span></label>
    <button class="btn btn-outline small" type="submit" data-submit>Save preference</button>
    <p class="form-status" data-form-status role="status" aria-live="polite"></p>
  </form>
  ${['submitted', 'resubmitted', 'needs_correction', 'approved'].includes(a.status) && phaseAt(e.status, c, app.now) !== 'closed'
    ? html`<details class="withdraw"><summary>Withdraw my application</summary>
      <form action="/api/s/${token}/preferences" method="post" data-ajax-form data-confirm="Withdraw your application? This cannot be undone.">
        <input type="hidden" name="withdraw" value="1"><button class="btn btn-danger small" type="submit" data-submit>Withdraw application</button>
        <p class="form-status" data-form-status role="status" aria-live="polite"></p></form></details>`
    : ''}
</section>
${phaseNotice(e, app.now)}
</main>`;

  return htmlResponse(
    page(
      { title: `${a.reg_number} | ${e.name}`, noindex: true, tag: e.short_name, homeHref: `/${e.id}`, scripts: ['/static/js/common.js'] },
      body,
    ),
    200,
    { 'Referrer-Policy': 'no-referrer' },
  );
}

// ---------- Corrections and replacement video ----------

export async function statusUpdateApi(app: App, token: string): Promise<Response> {
  const { req, env, now } = app;
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!sameOrigin(req)) return json({ error: 'Invalid request origin.' }, 403);
  const a = await getArtistByToken(env.DB, token);
  if (!a) return json({ error: 'This status link is not valid.' }, 404);
  const e = await getEvent(env.DB, a.event_id);
  if (!e) return json({ error: 'Event not found.' }, 404);
  const ipH = await ipHash(env, req);
  if (!(await rateLimit(env.DB, `upd:${a.id}`, 20, 3600, now))) return json({ error: 'Too many updates. Please wait a while.' }, 429);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: 'The form could not be read.' }, 400);
  }
  const get = (k: string) => {
    const v = form.get(k);
    return typeof v === 'string' ? v : '';
  };
  const t = iso(now);
  const db = env.DB;
  const mode = get('mode');

  if (mode === 'video') {
    const ok = a.video_status === 'broken' && !a.pending_video_url && ['submitted', 'resubmitted', 'approved', 'needs_correction'].includes(a.status) && canReplaceVideo(e.status, e.config, now);
    if (!ok) return json({ error: 'A replacement video is not needed or can no longer be sent.' }, 409);
    const v = parseVideoUrl(get('videoUrl'));
    const fields: Record<string, string> = {};
    if (!isVideoLink(v)) fields.videoUrl = v.error;
    if (!['on', 'true', '1'].includes(get('copyrightConfirmed'))) fields.copyrightConfirmed = 'Please confirm you have the rights to publish this video.';
    if (Object.keys(fields).length || !isVideoLink(v)) return json({ error: 'Please check the highlighted fields.', fields }, 422);
    if (v.platform === 'youtube' && (await checkYouTube(v.canonical)).status === 'unavailable') {
      return json({ error: 'Please check the highlighted fields.', fields: { videoUrl: "We couldn't find that YouTube video. Is it Public or Unlisted?" } }, 422);
    }
    await db.batch([
      db.prepare('UPDATE artist_profiles SET pending_video_platform = ?, pending_video_url = ?, pending_video_id = ?, pending_video_at = ? WHERE artist_id = ?').bind(v.platform, v.canonical, v.id, t, a.id),
      db.prepare('UPDATE artists SET copyright_confirmed_at = ?, updated_at = ? WHERE id = ?').bind(t, t, a.id),
      auditStmt(db, { eventId: e.id, actor: 'artist', action: 'artist.video_replaced', entity: 'artist', entityId: a.id, detail: { url: v.canonical }, ipHash: ipH }, now),
    ]);
    app.ctx.waitUntil(notifyAdmins(env, e, a, 'video_replaced', now).catch((err) => console.error(err)));
    return json({ ok: true, redirect: `/s/${token}?updated=1` });
  }

  // Correction
  if (a.status !== 'needs_correction') return json({ error: 'Your application is not waiting for corrections.' }, 409);
  if (!canArtistCorrect(e.status, e.config, now)) return json({ error: 'The correction deadline has passed. Please message us on Facebook.' }, 409);
  const v = validateCorrection(
    {
      stageName: get('stageName'),
      category: get('category'),
      bio: get('bio'),
      videoUrl: get('videoUrl'),
      city: get('city'),
      mobile: get('mobile'),
      email: get('email'),
      facebookContact: get('facebookContact'),
    },
    e.config,
    a.country,
  );
  const photo = await sniffPhoto(form.get('photo'), false);
  const fields = { ...v.errors };
  if (photo && 'error' in photo) fields.photo = photo.error;
  if (Object.keys(fields).length || !v.data) return json({ error: 'Please check the highlighted fields.', fields }, 422);
  const d = v.data;
  const candidate = { stageName: d.stageName, isGroup: !!a.is_group, contactName: a.contact_name, dob: a.date_of_birth, mobile: d.mobile, email: d.email };
  const dup = await findDuplicate(db, e.id, candidate, a.id);
  if (dup) return duplicateResponse(dup);
  const keys = await registrationKeys(env, candidate);
  let videoStatus = a.video_url === d.video.canonical ? a.video_status : 'unchecked';
  let videoTitle = a.video_url === d.video.canonical ? a.video_title : null;
  if (a.video_url !== d.video.canonical && d.video.platform === 'youtube') {
    const yt = await checkYouTube(d.video.canonical);
    if (yt.status === 'unavailable') return json({ error: 'Please check the highlighted fields.', fields: { videoUrl: "We couldn't find that YouTube video. Is it Public or Unlisted?" } }, 422);
    if (yt.status === 'ok') {
      videoStatus = 'ok';
      videoTitle = yt.title || null;
    }
  }
  // A photo uploaded by this request (deleted again if the update is refused).
  let uploadedPhotoKey: string | null = null;
  if (photo && !('error' in photo)) {
    uploadedPhotoKey = `photos/${e.id}/${a.id}/${randomToken(9)}.${photo.ext}`;
    await env.MEDIA.put(uploadedPhotoKey, photo.bytes, { httpMetadata: { contentType: photo.type } });
  }
  const photoKey = uploadedPhotoKey ?? a.photo_key;
  let slug = a.slug;
  if (d.stageName !== a.stage_name && !a.published) {
    const base = slugify(d.stageName);
    slug = uniqueSlugFrom(base, await takenSlugs(db, e.id, base, a.id));
  }
  const correctionStmts = [
    // Re-claim this entry's keys (stage name, contact details may have changed) atomically with the edit.
    ...claimKeysStmts(db, e.id, a.id, keys, t),
    db.prepare(
      `UPDATE artist_profiles SET stage_name = ?, slug = ?, category = ?, bio = ?, public_city = ?, photo_key = ?, video_platform = ?, video_url = ?, video_id = ?, video_title = ?, video_status = ?, og_key = NULL WHERE artist_id = ?`,
    ).bind(d.stageName, slug, d.category, d.bio, d.city, photoKey, d.video.platform, d.video.canonical, d.video.id, videoTitle, videoStatus, a.id),
    db.prepare("UPDATE artists SET status = 'resubmitted', city = ?, mobile = ?, email = ?, facebook_contact = ?, updated_at = ? WHERE id = ?").bind(d.city, d.mobile, d.email, d.facebookContact, t, a.id),
    db.prepare('INSERT INTO review_events (artist_id, event_id, from_status, to_status, message, actor, created_at) VALUES (?,?,?,?,?,?,?)').bind(a.id, e.id, a.status, 'resubmitted', null, 'artist', t),
    auditStmt(db, { eventId: e.id, actor: 'artist', action: 'artist.resubmit', entity: 'artist', entityId: a.id, ipHash: ipH }, now),
  ];
  try {
    await db.batch(correctionStmts);
  } catch (err) {
    if (uploadedPhotoKey) await env.MEDIA.delete(uploadedPhotoKey).catch(() => {});
    if (isKeyConflict(err)) return duplicateResponse(await conflictKind(db, e.id, keys, a.id));
    throw err;
  }
  const updated = await getArtistByToken(db, token);
  if (updated) app.ctx.waitUntil(notifyAdmins(env, e, updated, 'resubmitted', now).catch((err) => console.error(err)));
  return json({ ok: true, redirect: `/s/${token}?updated=1` });
}

export async function preferencesApi(app: App, token: string): Promise<Response> {
  const { req, env, now } = app;
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!sameOrigin(req)) return json({ error: 'Invalid request origin.' }, 403);
  const a = await getArtistByToken(env.DB, token);
  if (!a) return json({ error: 'This status link is not valid.' }, 404);
  const e = (await getEvent(env.DB, a.event_id)) as EventRec;
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: 'The form could not be read.' }, 400);
  }
  const t = iso(now);
  const ipH = await ipHash(env, req);
  if (form.get('withdraw') === '1') {
    if (!['submitted', 'resubmitted', 'needs_correction', 'approved'].includes(a.status)) return json({ error: 'This application cannot be withdrawn.' }, 409);
    await env.DB.batch([
      env.DB.prepare("UPDATE artists SET status = 'withdrawn', updated_at = ? WHERE id = ?").bind(t, a.id),
      releaseKeysStmt(env.DB, a.id),
      env.DB.prepare('UPDATE artist_profiles SET published = 0 WHERE artist_id = ?').bind(a.id),
      env.DB.prepare('INSERT INTO review_events (artist_id, event_id, from_status, to_status, message, actor, created_at) VALUES (?,?,?,?,?,?,?)').bind(a.id, e.id, a.status, 'withdrawn', 'Withdrawn by artist', 'artist', t),
      auditStmt(env.DB, { eventId: e.id, actor: 'artist', action: 'artist.withdraw', entity: 'artist', entityId: a.id, ipHash: ipH }, now),
    ]);
    return json({ ok: true, redirect: `/s/${token}` });
  }
  const opt = ['on', 'true', '1'].includes(String(form.get('announcementsOptIn') || ''));
  await env.DB.batch([
    env.DB.prepare('UPDATE artists SET announcements_opt_in = ?, announcements_opt_in_at = ?, updated_at = ? WHERE id = ?').bind(opt ? 1 : 0, t, t, a.id),
    auditStmt(env.DB, { eventId: e.id, actor: 'artist', action: opt ? 'artist.optin' : 'artist.optout', entity: 'artist', entityId: a.id, ipHash: ipH }, now),
  ]);
  return json({ ok: true, message: opt ? 'Saved: you will receive ministry announcements.' : 'Saved: you will not receive ministry announcements.' });
}
