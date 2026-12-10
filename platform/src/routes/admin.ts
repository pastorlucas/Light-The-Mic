// Admin: applications, review, guardians, communication, settings, users, export, audit, promo.
import type { App } from '../types.ts';
import { adminEmail, can, isSuperAdmin, loadAdmin, type Role } from '../lib/auth.ts';
import { validateConfig, withDefaults, type EventConfig } from '../lib/config.ts';
import {
  audit,
  auditStmt,
  getArtist,
  getEvent,
  getGuardians,
  getMembers,
  listEvents,
  publicArtistUrl,
  releaseKeysStmt,
  statusToken,
  statusTokenHash,
  statusUrl,
  type ArtistRow,
  type EventRec,
} from '../lib/db.ts';
import { checkYouTube, facebookRescrape } from '../lib/external.ts';
import { html, jsonScript, money, page, raw, type Raw } from '../lib/html.ts';
import { cookie, htmlResponse, ipHash, isFormRequest, json, readJson, redirect, sameOrigin } from '../lib/http.ts';
import { KIND_LABELS, renderMessage, type Audience, type MessageKind } from '../lib/messages.ts';
import { messageContext, notifyArtist } from '../lib/notify.ts';
import { canApprove, canArtistCorrect, formatLocal, formatShort, fromLocalInput, iso, phaseAt, toLocalInput } from '../lib/time.ts';
import { CONTACT_LABELS, STATUS_LABELS, videoEmbed } from '../lib/ui.ts';
import { adminPage, back, csv, csvResponse, flashFrom, forbidden, formFields, localTime, type AdminCtx } from './admin-shared.ts';
import { finalistsAdmin, judgePage, votesAdmin } from './admin-results.ts';

export async function adminRouter(app: App, segs: string[]): Promise<Response> {
  const { env, req } = app;

  // Development-only sign-in switcher and test clock.
  if (segs[0] === 'dev' && env.ENVIRONMENT === 'development') return devSwitcher(app);

  const email = await adminEmail(req, env);
  const admin = await loadAdmin(env.DB, email);
  if (!admin) {
    return forbidden({ ...app, admin: { email: email || '', name: '', roles: [] } }, email ? `${email} is not an authorised Light The Mic administrator.` : 'Please sign in.');
  }
  if (req.method === 'POST' && !sameOrigin(req)) return json({ error: 'Invalid request origin.' }, 403);
  // Admin pages accept only HTML form posts (the JSON / image endpoints live under /admin/api).
  if (req.method === 'POST' && segs[0] !== 'api' && !isFormRequest(req)) return json({ error: 'Unsupported submission type.' }, 415);
  const a: AdminCtx = { ...app, admin };

  if (segs.length === 0) return eventsIndex(a);
  if (segs[0] === 'users') return isSuperAdmin(admin) ? usersPage(a) : forbidden(a);
  if (segs[0] === 'api' && segs[1] === 'e') return adminApi(a, segs.slice(2));
  if (segs[0] !== 'e' || !segs[1]) return forbidden(a, 'Unknown page.');

  const e = await getEvent(env.DB, segs[1]);
  if (!e) return forbidden(a, 'Unknown event.');
  if (!can(admin, e.id, 'view')) return forbidden(a, 'You are not authorised for this event.');
  const sub = segs[2];
  if (!sub) return can(admin, e.id, 'review') ? dashboard(a, e) : redirect(`/admin/e/${e.id}/judge`);
  if (sub === 'a' && segs[3]) return can(admin, e.id, 'review') ? artistAdmin(a, e, segs[3], segs[4]) : forbidden(a);
  if (sub === 'settings') return can(admin, e.id, 'settings') ? settingsPage(a, e) : forbidden(a);
  if (sub === 'export') return can(admin, e.id, 'export') ? exportPage(a, e, segs[3]) : forbidden(a);
  if (sub === 'audit') return can(admin, e.id, 'review') ? auditPage(a, e) : forbidden(a);
  if (sub === 'promo') return can(admin, e.id, 'review') ? promoPage(a, e) : forbidden(a);
  if (sub === 'votes') return can(admin, e.id, 'votes') ? votesAdmin(a, e) : forbidden(a);
  if (sub === 'results') return can(admin, e.id, 'finalize') ? finalistsAdmin(a, e) : forbidden(a);
  if (sub === 'judge') return can(admin, e.id, 'judge') ? judgePage(a, e) : forbidden(a);
  return forbidden(a, 'Unknown page.');
}

// ---------- Development switcher ----------

async function devSwitcher(app: App): Promise<Response> {
  const { req, env } = app;
  if (req.method === 'POST') {
    const f = await formFields(req);
    const headers = new Headers({ Location: f('next') || '/admin' });
    headers.append('Set-Cookie', cookie(env, 'ltm_dev_admin', f('email'), { maxAge: 86400 * 30 }));
    headers.append('Set-Cookie', f('now') ? cookie(env, 'ltm_dev_now', f('now'), { maxAge: 86400 * 30, httpOnly: false }) : cookie(env, 'ltm_dev_now', '', { maxAge: 0 }));
    return new Response(null, { status: 303, headers });
  }
  const users = await env.DB.prepare('SELECT email, name FROM admin_users ORDER BY email').all<{ email: string; name: string }>();
  return htmlResponse(
    page(
      { title: 'Dev switcher', noindex: true, bodyClass: 'admin' },
      html`<main class="wrap section narrow"><h1>Development switcher</h1>
<form method="post" class="stack">
<label>Sign in as <select name="email">${users.results.map((u) => html`<option value="${u.email}">${u.email} (${u.name})</option>`)}</select></label>
<label>Test clock (ISO UTC, blank = real time) <input name="now" placeholder="2027-01-12T02:00:00Z"></label>
<p class="hint">Examples: registration 2026-12-20T02:00:00Z · review window 2027-01-11T06:00:00Z · voting 2027-01-12T02:00:00Z · after voting 2027-01-22T11:00:00Z</p>
<input type="hidden" name="next" value="/admin"><button class="btn btn-primary" type="submit">Apply</button></form></main>`,
    ),
  );
}

// ---------- Events index ----------

async function eventsIndex(a: AdminCtx): Promise<Response> {
  const events = (await listEvents(a.env.DB)).filter((e) => can(a.admin, e.id, 'view'));
  if (events.length === 1 && !isSuperAdmin(a.admin)) return redirect(`/admin/e/${events[0].id}`);
  return adminPage(
    a,
    null,
    'Events',
    html`<h1>Light The Mic events</h1>
<ul class="list">${events.map((e) => html`<li><a href="/admin/e/${e.id}"><strong>${e.name}</strong></a> <span class="pill">${e.status}</span></li>`)}</ul>
${isSuperAdmin(a.admin) ? html`<details class="form-section"><summary>Create a new event</summary>
<form method="post" action="/admin/api/e/_new/create" class="stack">
<label>Event id (lowercase, e.g. davao-2028) <input name="id" required pattern="[a-z0-9-]{3,40}"></label>
<label>Name <input name="name" required placeholder="Light The Mic Davao 2028"></label>
<label>Short name <input name="short_name" required placeholder="Davao 2028"></label>
<label>City <input name="city" required></label><label>Country <input name="country" required value="Philippines"></label>
<label>Venue <input name="venue" required></label>
<label>Registration number prefix <input name="id_prefix" required placeholder="LTM-DVO" pattern="[A-Z0-9-]{3,16}"></label>
<label>Copy settings from <select name="copy_from">${events.map((e) => html`<option value="${e.id}">${e.name}</option>`)}</select></label>
<p class="hint">The new event starts as a draft. Set its dates, prizes and links in Settings, then set status to Active.</p>
<button class="btn btn-primary" type="submit">Create draft event</button></form></details>` : ''}`,
    flashFrom(a),
  );
}

// ---------- Applications dashboard ----------

async function dashboard(a: AdminCtx, e: EventRec): Promise<Response> {
  const db = a.env.DB;
  const q = (a.url.searchParams.get('q') || '').trim();
  const filter = a.url.searchParams.get('f') || 'review';
  const counts = await db
    .prepare('SELECT status, COUNT(*) AS n FROM artists WHERE event_id = ? GROUP BY status')
    .bind(e.id)
    .all<{ status: string; n: number }>();
  const cnt: Record<string, number> = {};
  for (const r of counts.results) cnt[r.status] = r.n;
  const total = Object.values(cnt).reduce((s, n) => s + n, 0);
  const extra = await db
    .prepare(
      `SELECT
        (SELECT COUNT(DISTINCT g.artist_id) FROM guardians g JOIN artists x ON x.id = g.artist_id WHERE g.event_id = ? AND g.verified_at IS NULL AND x.status NOT IN ('rejected','withdrawn')) AS guardian_pending,
        (SELECT COUNT(*) FROM artists WHERE event_id = ? AND contact_status IN ('not_contacted','awaiting_reply') AND status NOT IN ('rejected','withdrawn')) AS not_connected,
        (SELECT COUNT(*) FROM artist_profiles p JOIN artists x ON x.id = p.artist_id WHERE p.event_id = ? AND (p.video_status = 'broken' OR p.pending_video_url IS NOT NULL) AND x.status NOT IN ('rejected','withdrawn')) AS video_issues`,
    )
    .bind(e.id, e.id, e.id)
    .first<{ guardian_pending: number; not_connected: number; video_issues: number }>();

  const where: string[] = ['a.event_id = ?'];
  const binds: unknown[] = [e.id];
  const filters: Record<string, string> = {
    review: "a.status IN ('submitted','resubmitted')",
    correction: "a.status = 'needs_correction'",
    approved: "a.status = 'approved'",
    rejected: "a.status IN ('rejected','withdrawn')",
    guardian: "a.guardian_required = 1 AND EXISTS (SELECT 1 FROM guardians g WHERE g.artist_id = a.id AND g.verified_at IS NULL)",
    contact: "a.contact_status IN ('not_contacted','awaiting_reply') AND a.status NOT IN ('rejected','withdrawn')",
    video: "(p.video_status = 'broken' OR p.pending_video_url IS NOT NULL OR (p.video_status = 'unchecked' AND a.status IN ('submitted','resubmitted')))",
    all: '1 = 1',
  };
  where.push(filters[filter] || filters.review);
  if (q) {
    where.push('(a.reg_number LIKE ? OR p.stage_name LIKE ? OR a.contact_name LIKE ?)');
    binds.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const rows = await db
    .prepare(
      `SELECT a.id, a.reg_number, a.status, a.contact_status, a.guardian_required, a.age_at_event, a.created_at, a.is_group,
        p.stage_name, p.category, p.video_status, p.pending_video_url, p.video_platform,
        (SELECT COUNT(*) FROM guardians g WHERE g.artist_id = a.id AND g.verified_at IS NULL) AS guardians_pending
       FROM artists a JOIN artist_profiles p ON p.artist_id = a.id WHERE ${where.join(' AND ')}
       ORDER BY CASE a.status WHEN 'resubmitted' THEN 0 WHEN 'submitted' THEN 1 ELSE 2 END, a.created_at ASC LIMIT 500`,
    )
    .bind(...binds)
    .all<Record<string, string | number | null>>();

  const c = e.config;
  const off = e.utc_offset_minutes;
  const chip = (key: string, label: string, n?: number) =>
    html`<a class="chip${filter === key ? ' active' : ''}" href="/admin/e/${e.id}?f=${key}">${label}${n !== undefined ? html` <b>${n}</b>` : ''}</a>`;

  const body = html`<h1>${e.name}: Applications</h1>
<div class="kpis">
  <div><b>${total}</b><span>Total</span></div>
  <div><b>${(cnt.submitted || 0) + (cnt.resubmitted || 0)}</b><span>Awaiting review</span></div>
  <div><b>${cnt.approved || 0}</b><span>Approved</span></div>
  <div><b>${extra?.guardian_pending || 0}</b><span>Guardian checks</span></div>
  <div><b>${extra?.not_connected || 0}</b><span>Not yet connected</span></div>
</div>
<div class="schedule-mini">
  <span>Registration closes <b>${formatShort(c.registration_closes, off)}</b></span>
  <span>Corrections close <b>${formatShort(c.correction_closes, off)}</b></span>
  <span>Voting <b>${formatShort(c.voting_opens, off)} – ${formatShort(c.voting_closes, off)}</b></span>
  <span>Now: <b>${phaseAt(e.status, c, a.now)}</b></span>
</div>
${!c.facebook_page_url || !c.messenger_url ? html`<div class="notice warn">The official Facebook page and Messenger links are not set yet. <a href="/admin/e/${e.id}/settings">Add them in Settings</a> so they appear on every page and message.</div>` : ''}
<div class="chips">
  ${chip('review', 'Needs review', (cnt.submitted || 0) + (cnt.resubmitted || 0))}
  ${chip('correction', 'Correction requested', cnt.needs_correction || 0)}
  ${chip('guardian', 'Guardian pending', extra?.guardian_pending || 0)}
  ${chip('contact', 'Not connected', extra?.not_connected || 0)}
  ${chip('video', 'Video issues', extra?.video_issues || 0)}
  ${chip('approved', 'Approved', cnt.approved || 0)}
  ${chip('rejected', 'Rejected / withdrawn', (cnt.rejected || 0) + (cnt.withdrawn || 0))}
  ${chip('all', 'All', total)}
</div>
<form class="search" method="get"><input type="hidden" name="f" value="${filter}"><input name="q" value="${q}" placeholder="Search name or LTM number" aria-label="Search"><button class="btn btn-outline" type="submit">Search</button></form>
<div class="app-list">
${rows.results.length
    ? rows.results.map(
        (r) => html`<a class="app-row" href="/admin/e/${e.id}/a/${r.id}">
  <span class="app-row-main"><b>${r.stage_name}</b><small>${r.reg_number} · ${r.category}${r.is_group ? ' · group' : ''}</small></span>
  <span class="app-row-tags">
    <span class="status-pill status-${r.status}">${STATUS_LABELS[String(r.status)] || r.status}</span>
    ${Number(r.age_at_event) < 18 || Number(r.guardian_required) ? html`<span class="pill pill-warn">U18</span>` : ''}
    ${Number(r.guardians_pending) ? html`<span class="pill pill-warn">Guardian pending</span>` : ''}
    ${r.contact_status !== 'connected' ? html`<span class="pill">${CONTACT_LABELS[String(r.contact_status)]}</span>` : html`<span class="pill pill-ok">Connected</span>`}
    ${r.video_status === 'broken' ? html`<span class="pill pill-bad">Video broken</span>` : r.pending_video_url ? html`<span class="pill pill-warn">New video</span>` : r.video_status === 'unchecked' ? html`<span class="pill">Video unchecked</span>` : ''}
  </span>
</a>`,
      )
    : html`<p class="muted">Nothing here.</p>`}
</div>`;
  return adminPage(a, e, 'Applications', body, flashFrom(a));
}

// ---------- Artist detail ----------

const REVIEWABLE = ['submitted', 'resubmitted', 'needs_correction', 'rejected'];

function approveBlockers(e: EventRec, r: ArtistRow, guardiansPending: number, now: number): string[] {
  const out: string[] = [];
  if (!['submitted', 'resubmitted', 'needs_correction', 'rejected'].includes(r.status)) out.push(`Status is "${STATUS_LABELS[r.status]}".`);
  if (guardiansPending) out.push('Parent/guardian consent has not been verified.');
  if (r.video_status === 'broken') out.push('The video is marked unavailable.');
  if (r.pending_video_url) out.push('A replacement video is waiting for review.');
  if (!r.photo_key) out.push('No photo.');
  if (!canApprove(e.config, now)) out.push('Voting has started: no contestants may join after voting begins.');
  return out;
}

async function artistAdmin(a: AdminCtx, e: EventRec, artistId: string, action: string | undefined): Promise<Response> {
  const r = await getArtist(a.env.DB, e.id, artistId);
  if (!r) return forbidden(a, 'Application not found.');
  if (action && a.req.method === 'POST') return artistAction(a, e, r, action);
  if (action) return redirect(`/admin/e/${e.id}/a/${r.id}`);

  const db = a.env.DB;
  const env = a.env;
  const guardians = await getGuardians(db, r.id);
  const members = await getMembers(db, r.id);
  const guardiansPending = guardians.filter((g) => !g.verified_at).length;
  const history = await db.prepare('SELECT * FROM review_events WHERE artist_id = ? ORDER BY id DESC').bind(r.id).all<Record<string, string>>();
  const comms = await db.prepare('SELECT * FROM comm_log WHERE artist_id = ? ORDER BY id DESC LIMIT 100').bind(r.id).all<Record<string, string>>();
  const notes = await db.prepare('SELECT kind, to_address, status, created_at FROM notifications WHERE artist_id = ? ORDER BY id DESC LIMIT 50').bind(r.id).all<Record<string, string>>();
  const blockers = approveBlockers(e, r, guardiansPending, a.now);
  const sUrl = await statusUrl(env, r.id, r.token_version);
  const pUrl = publicArtistUrl(env, e.id, r.slug);
  const c = e.config;
  const minor = !!r.guardian_required;
  const correctionOpen = canArtistCorrect(e.status, c, a.now);
  const isUrl = /^https?:\/\//i.test(r.facebook_contact) || /^(www\.)?(facebook\.com|fb\.com|m\.me)\//i.test(r.facebook_contact);

  // Messenger templates
  const ctx = await messageContext(env, e, r);
  const kinds: MessageKind[] = ['received', 'approved', 'correction', 'rejected', 'video_unavailable', 'finalist'];
  const tpl = (kind: MessageKind, audience: Audience, guardianName = '', minorName = r.contact_name) => {
    const m = renderMessage(kind, audience, { ...ctx, guardianName, minorName });
    const id = `tpl-${kind}-${audience}-${guardianName.replace(/\W/g, '')}`;
    return html`<details class="tpl"><summary>${KIND_LABELS[kind]}${audience === 'guardian' ? html` <em>(to ${guardianName})</em>` : ''}</summary>
  <textarea id="${id}" rows="8" readonly>${m.body}</textarea>
  <div class="tpl-actions">
    <button class="btn btn-primary small" type="button" data-copy="#${id}" data-log-url="/admin/api/e/${e.id}/a/${r.id}/comm" data-log-template="${kind}" data-log-recipient="${audience}">Copy &amp; log as sent</button>
    ${c.page_inbox_url ? html`<a class="btn btn-outline small" href="${c.page_inbox_url}" target="_blank" rel="noopener">Open Page inbox</a>` : ''}
  </div></details>`;
  };

  const body = html`<p><a href="/admin/e/${e.id}">← Applications</a></p>
<header class="detail-head">
  <div><p class="eyebrow">${r.reg_number}</p><h1>${r.stage_name}</h1><p>${r.category}${r.is_group ? ` · group of ${members.length + 1}` : ' · solo'}</p></div>
  <div class="detail-tags"><span class="status-pill status-${r.status}">${STATUS_LABELS[r.status]}</span><span class="pill">${CONTACT_LABELS[r.contact_status]}</span>${minor ? html`<span class="pill pill-warn">Under 18</span>` : ''}</div>
</header>
${a.url.searchParams.get('approved') === '1' ? html`<div id="og-generate" data-upload="/admin/api/e/${e.id}/a/${r.id}/og"></div>${jsonScript('promo-data', await adminPromoData(a, e, r))}` : ''}
${minor ? html`<div class="notice warn safeguarding"><strong>Safeguarding</strong><p>${c.safeguarding_note}</p></div>` : ''}

<div class="detail-grid">
<section class="panel">
  <h2>Performance</h2>
  <img class="detail-photo" src="/media/photo/${r.id}" alt="Artist photo">
  ${videoEmbed(r)}
  <p>Video: <b>${r.video_status}</b> on ${r.video_platform}${r.video_title ? ` · "${r.video_title}"` : ''}${r.video_checked_at ? ` · checked ${localTime(e, r.video_checked_at)}` : ''}</p>
  <p class="hint">Check: appropriate Christian content, max ${c.video_max_minutes} minutes, plays correctly, matches the artist.</p>
  <form method="post" action="/admin/e/${e.id}/a/${r.id}/video" class="inline-form">
    <button class="btn btn-outline small" name="video_status" value="ok">Video OK</button>
    <input name="note" placeholder="Note to artist if unavailable (optional)">
    <button class="btn btn-danger small" name="video_status" value="broken" data-confirm="Mark the video unavailable and ask the artist for a replacement?">Unavailable: request replacement</button>
  </form>
  ${r.pending_video_url
    ? html`<div class="notice"><strong>Replacement video submitted</strong> ${localTime(e, r.pending_video_at)}
    ${videoEmbed({ video_platform: r.pending_video_platform || '', video_id: r.pending_video_id, video_url: r.pending_video_url, video_status: 'ok', stage_name: r.stage_name })}
    <form method="post" action="/admin/e/${e.id}/a/${r.id}/pending-video" class="inline-form">
      <button class="btn btn-primary small" name="decision" value="accept">Accept new video</button>
      <button class="btn btn-danger small" name="decision" value="reject">Reject new video</button></form></div>`
    : ''}
  <h3>Biography / testimony</h3><p class="pre">${r.bio}</p>
</section>

<section class="panel">
  <h2>Review decision</h2>
  ${blockers.length && REVIEWABLE.includes(r.status) ? html`<ul class="blockers">${blockers.map((b) => html`<li>${b}</li>`)}</ul>` : ''}
  <form method="post" action="/admin/e/${e.id}/a/${r.id}/approve"><button class="btn btn-primary btn-xl" ${blockers.length ? raw('disabled') : ''} data-confirm="Approve ${r.stage_name}? Their public voting page goes live immediately.">Approve</button></form>
  <form method="post" action="/admin/e/${e.id}/a/${r.id}/correction" class="stack">
    <label>Request correction: what should the artist change?<textarea name="message" required rows="3">${r.status === 'needs_correction' ? r.status_message || '' : ''}</textarea></label>
    ${!correctionOpen ? html`<p class="hint warn">The correction deadline (${formatShort(c.correction_closes, e.utc_offset_minutes)}) has passed. The artist cannot edit online.</p>` : ''}
    <button class="btn btn-outline" ${['approved', 'withdrawn'].includes(r.status) ? raw('disabled') : ''}>Request correction</button>
  </form>
  <form method="post" action="/admin/e/${e.id}/a/${r.id}/reject" class="stack">
    <label>Reject: reason (shared with the artist)<textarea name="message" required rows="2"></textarea></label>
    <button class="btn btn-danger" ${r.status === 'rejected' || r.status === 'withdrawn' ? raw('disabled') : ''} data-confirm="Reject this application${r.status === 'approved' ? ' and remove it from public voting' : ''}?">Reject</button>
  </form>
  ${r.status !== 'withdrawn' ? html`<form method="post" action="/admin/e/${e.id}/a/${r.id}/withdraw"><button class="btn btn-link small" data-confirm="Mark as withdrawn at the artist's request?">Mark withdrawn (artist request)</button></form>` : ''}
  <h3>Links</h3>
  <div class="copy-row"><input readonly id="status-url" value="${sUrl}" aria-label="Status link"><button class="btn btn-outline small" type="button" data-copy="#status-url">Copy status link</button></div>
  ${r.status === 'approved' ? html`<p><a class="btn btn-outline small" href="${pUrl}" target="_blank">Open public voting page</a> <button class="btn btn-outline small" type="button" data-og-regenerate data-upload="/admin/api/e/${e.id}/a/${r.id}/og">Regenerate Facebook preview card</button></p>${a.url.searchParams.get('approved') === '1' ? '' : jsonScript('promo-data', await adminPromoData(a, e, r))}` : ''}
  <form method="post" action="/admin/e/${e.id}/a/${r.id}/reset-link"><button class="btn btn-link small" data-confirm="Create a new private status link? The old link stops working.">Reset private status link</button></form>
  <form method="post" action="/admin/e/${e.id}/a/${r.id}/profile" class="inline-form">
    <label class="check-row"><input type="checkbox" name="hide_city" ${r.hide_city ? raw('checked') : ''}><span>Hide city on public page</span></label>
    <button class="btn btn-outline small">Save</button></form>
</section>

<section class="panel">
  <h2>Communication</h2>
  <form method="post" action="/admin/e/${e.id}/a/${r.id}/contact" class="stack">
    <label>Have we established communication?<select name="contact_status">${Object.entries(CONTACT_LABELS).map(([k, v]) => html`<option value="${k}" ${k === r.contact_status ? raw('selected') : ''}>${v}</option>`)}</select></label>
    <div class="form-grid two">
      <label>Channel<select name="channel"><option value="messenger">Messenger</option><option value="call">Phone call</option><option value="sms">SMS</option><option value="email">Email</option><option value="in_person">In person</option><option value="other">Other</option></select></label>
      <label>Direction<select name="direction"><option value="outbound">We contacted them</option><option value="inbound">They contacted us</option></select></label>
      <label>With<select name="recipient"><option value="artist">Artist</option>${minor ? html`<option value="guardian">Parent/guardian</option>` : ''}</select></label>
    </div>
    <label>Note <span class="optional">(optional)</span><input name="note" maxlength="500"></label>
    <button class="btn btn-primary">Save &amp; log</button>
  </form>
  <h3>Ready-to-copy Messenger messages</h3>
  <p class="hint">Copy a message, paste it into the Light The Mic Page inbox, and it is logged here. For under-18 artists, message the parent/guardian as well.</p>
  ${kinds.map((k) => tpl(k, 'artist'))}
  ${minor ? guardians.map((g) => html`${tpl('guardian_verify', 'guardian', g.guardian_name, g.minor_name)}${kinds.map((k) => tpl(k, 'guardian', g.guardian_name, g.minor_name))}`) : ''}
</section>

<section class="panel">
  <h2>Private details</h2>
  <dl class="kv">
    <dt>Full name</dt><dd>${r.contact_name}</dd>
    <dt>Date of birth</dt><dd>${r.date_of_birth} (age ${r.age_at_event} on ${c.age_reference_date})</dd>
    <dt>City / country</dt><dd>${r.city}, ${r.country}</dd>
    <dt>Church</dt><dd>${r.church || '—'}</dd>
    <dt>Facebook / Messenger</dt><dd>${isUrl ? html`<a href="${/^https?:/i.test(r.facebook_contact) ? r.facebook_contact : `https://${r.facebook_contact}`}" target="_blank" rel="noopener">${r.facebook_contact}</a>` : r.facebook_contact}</dd>
    <dt>Mobile</dt><dd>${r.mobile ? html`<a href="tel:${r.mobile}">${r.mobile}</a>` : '—'}</dd>
    <dt>Email</dt><dd>${r.email ? html`<a href="mailto:${r.email}">${r.email}</a>` : '— (none given)'}</dd>
    <dt>Announcements</dt><dd>${r.announcements_opt_in ? `Opted in ${localTime(e, r.announcements_opt_in_at)}` : 'Not opted in'}</dd>
    <dt>Consents</dt><dd>Rules, copyright &amp; publication accepted ${localTime(e, r.publish_consent_at)} (v${r.consent_version})</dd>
    <dt>Registered</dt><dd>${localTime(e, r.created_at)}</dd>
  </dl>
  ${members.length ? html`<h3>Group members</h3><ul>${members.map((m) => html`<li>${m.name}, born ${m.date_of_birth} (age ${m.age_at_event})${m.age_at_event < 18 ? html` <span class="pill pill-warn">U18</span>` : ''}</li>`)}</ul>` : ''}
  ${guardians.length
    ? html`<h3>Parents / guardians</h3>${guardians.map(
        (g) => html`<div class="guardian ${g.verified_at ? 'verified' : 'pending'}">
  <p><b>${g.guardian_name}</b> (${g.relationship}) for <b>${g.minor_name}</b><br>
  Mobile: <a href="tel:${g.mobile}">${g.mobile}</a>${g.email ? html` · <a href="mailto:${g.email}">${g.email}</a>` : ''}${g.facebook_contact ? ` · FB: ${g.facebook_contact}` : ''}<br>
  Consent stated by applicant ${localTime(e, g.consent_stated_at)}</p>
  ${g.verified_at
    ? html`<p class="ok">✔ Verified by ${g.verified_by} via ${g.verification_method} on ${localTime(e, g.verified_at)}${g.verification_note ? `: ${g.verification_note}` : ''}</p>`
    : html`<form method="post" action="/admin/e/${e.id}/a/${r.id}/guardian" class="stack">
    <input type="hidden" name="guardian_id" value="${g.id}">
    <label>How did you confirm consent directly with the guardian?<select name="method"><option value="messenger">Messenger conversation</option><option value="call">Phone call</option><option value="in_person">In person</option><option value="written">Signed form</option></select></label>
    <label>Note<input name="note" placeholder="e.g. Spoke with mother, consent confirmed"></label>
    <button class="btn btn-primary small" data-confirm="Confirm you personally verified this guardian's consent?">Mark consent verified</button></form>`}
</div>`,
      )}`
    : ''}
</section>

<section class="panel">
  <h2>History</h2>
  <h3>Review</h3><ul class="timeline">${history.results.map((h) => html`<li><b>${STATUS_LABELS[h.to_status] || h.to_status}</b> by ${h.actor} · ${localTime(e, h.created_at)}${h.message ? html`<br><span class="pre">${h.message}</span>` : ''}</li>`)}</ul>
  <h3>Communication log</h3><ul class="timeline">${comms.results.length ? comms.results.map((m) => html`<li>${m.direction === 'inbound' ? '⬅' : '➡'} ${m.channel} with ${m.recipient}${m.template ? ` · "${KIND_LABELS[m.template as MessageKind] || m.template}"` : ''} · ${m.admin_email} · ${localTime(e, m.created_at)}${m.note ? html`<br>${m.note}` : ''}</li>`) : html`<li class="muted">No communication logged yet.</li>`}</ul>
  <h3>Automatic emails</h3><ul class="timeline">${notes.results.length ? notes.results.map((n) => html`<li>${n.kind} → ${n.to_address} · <b>${n.status}</b> · ${localTime(e, n.created_at)}</li>`) : html`<li class="muted">None (no email address, or not sent).</li>`}</ul>
</section>
</div>`;
  return adminPage(a, e, `${r.reg_number} ${r.stage_name}`, body, { ...flashFrom(a), scripts: ['/static/vendor/qrcode.js', '/static/vendor/jsQR.js', '/static/js/promo.js'] });
}

async function adminPromoData(a: AdminCtx, e: EventRec, r: ArtistRow) {
  const off = e.utc_offset_minutes;
  const grand = e.prizes[0];
  return {
    eventName: e.name,
    shortName: e.short_name,
    city: e.city,
    dateLine: formatLocal(e.starts_at, off, e.config.timezone_label),
    venue: e.venue,
    grandPrize: grand ? money(grand.amount, grand.currency) : '',
    totalPrizes: money(e.prizes.reduce((s, p) => s + p.amount, 0)),
    votingLine: `Vote daily ${formatShort(e.config.voting_opens, off)} – ${formatShort(e.config.voting_closes, off)} ${e.config.timezone_label}`,
    registerLine: '',
    recruitmentUrl: e.config.recruitment_url,
    artist: { stageName: r.stage_name, category: r.category, photoUrl: `/media/photo/${r.id}`, voteUrl: publicArtistUrl(a.env, e.id, r.slug), slug: r.slug },
  };
}

async function artistAction(a: AdminCtx, e: EventRec, r: ArtistRow, action: string): Promise<Response> {
  const db = a.env.DB;
  const env = a.env;
  const now = a.now;
  const t = iso(now);
  const actor = a.admin.email;
  const ipH = await ipHash(env, a.req);
  const f = await formFields(a.req);
  const path = `/admin/e/${e.id}/a/${r.id}`;
  const reviewEvent = (to: string, message: string | null) =>
    db.prepare('INSERT INTO review_events (artist_id, event_id, from_status, to_status, message, actor, created_at) VALUES (?,?,?,?,?,?,?)').bind(r.id, e.id, r.status, to, message, actor, t);
  const log = (act: string, detail?: unknown) => auditStmt(db, { eventId: e.id, actor, action: act, entity: 'artist', entityId: r.id, detail, ipHash: ipH }, now);
  const notifyLater = (kind: MessageKind) =>
    a.ctx.waitUntil(
      (async () => {
        const fresh = await getArtist(db, e.id, r.id);
        if (fresh) await notifyArtist(env, e, fresh, kind, now);
      })().catch((err) => console.error(err)),
    );

  switch (action) {
    case 'approve': {
      const guardiansPending = (await getGuardians(db, r.id)).filter((g) => !g.verified_at).length;
      const blockers = approveBlockers(e, r, guardiansPending, now);
      if (blockers.length) return redirect(back(path, undefined, `Cannot approve: ${blockers.join(' ')}`));
      await db.batch([
        db.prepare("UPDATE artists SET status = 'approved', status_message = NULL, reviewed_at = ?, reviewed_by = ?, approved_at = ?, updated_at = ? WHERE id = ?").bind(t, actor, t, t, r.id),
        db.prepare('UPDATE artist_profiles SET published = 1 WHERE artist_id = ?').bind(r.id),
        reviewEvent('approved', null),
        log('artist.approve'),
      ]);
      notifyLater('approved');
      a.ctx.waitUntil(facebookRescrape(env, publicArtistUrl(env, e.id, r.slug)));
      return redirect(`${path}?approved=1&ok=${encodeURIComponent('Approved. Voting page published. Generating the Facebook preview card…')}`);
    }
    case 'correction': {
      const msg = f('message').slice(0, 1500);
      if (!msg) return redirect(back(path, undefined, 'Please write what the artist should correct.'));
      if (['approved', 'withdrawn'].includes(r.status)) return redirect(back(path, undefined, 'Corrections cannot be requested for this status.'));
      await db.batch([
        db.prepare("UPDATE artists SET status = 'needs_correction', status_message = ?, reviewed_at = ?, reviewed_by = ?, updated_at = ? WHERE id = ?").bind(msg, t, actor, t, r.id),
        db.prepare('UPDATE artist_profiles SET published = 0 WHERE artist_id = ?').bind(r.id),
        reviewEvent('needs_correction', msg),
        log('artist.request_correction', { message: msg }),
      ]);
      notifyLater('correction');
      return redirect(back(path, 'Correction requested. Copy the Messenger message below to notify the artist.'));
    }
    case 'reject': {
      const msg = f('message').slice(0, 1500);
      if (!msg) return redirect(back(path, undefined, 'Please give a reason.'));
      await db.batch([
        db.prepare("UPDATE artists SET status = 'rejected', status_message = ?, reviewed_at = ?, reviewed_by = ?, updated_at = ? WHERE id = ?").bind(msg, t, actor, t, r.id),
        db.prepare('UPDATE artist_profiles SET published = 0 WHERE artist_id = ?').bind(r.id),
        reviewEvent('rejected', msg),
        log('artist.reject', { message: msg, previous: r.status }),
      ]);
      notifyLater('rejected');
      return redirect(back(path, 'Application rejected.'));
    }
    case 'withdraw': {
      await db.batch([
        db.prepare("UPDATE artists SET status = 'withdrawn', updated_at = ? WHERE id = ?").bind(t, r.id),
        releaseKeysStmt(db, r.id),
        db.prepare('UPDATE artist_profiles SET published = 0 WHERE artist_id = ?').bind(r.id),
        reviewEvent('withdrawn', 'Withdrawn at artist request (recorded by admin)'),
        log('artist.withdraw'),
      ]);
      return redirect(back(path, 'Marked as withdrawn.'));
    }
    case 'guardian': {
      const gid = Number(f('guardian_id'));
      const method = ['messenger', 'call', 'in_person', 'written'].includes(f('method')) ? f('method') : 'other';
      const res = await db
        .prepare('UPDATE guardians SET verified_at = ?, verified_by = ?, verification_method = ?, verification_note = ? WHERE id = ? AND artist_id = ? AND verified_at IS NULL')
        .bind(t, actor, method, f('note').slice(0, 500) || null, gid, r.id)
        .run();
      if (!res.meta.changes) return redirect(back(path, undefined, 'Guardian not found or already verified.'));
      await log('guardian.verify', { guardianId: gid, method }).run();
      return redirect(back(path, 'Guardian consent verified.'));
    }
    case 'contact': {
      const status = Object.keys(CONTACT_LABELS).includes(f('contact_status')) ? f('contact_status') : r.contact_status;
      const channel = ['messenger', 'email', 'sms', 'call', 'in_person', 'other'].includes(f('channel')) ? f('channel') : 'messenger';
      const direction = f('direction') === 'inbound' ? 'inbound' : 'outbound';
      const recipient = f('recipient') === 'guardian' ? 'guardian' : 'artist';
      const note = f('note').slice(0, 500);
      const stmts = [db.prepare('UPDATE artists SET contact_status = ?, updated_at = ? WHERE id = ?').bind(status, t, r.id), log('artist.contact', { status, channel, direction, recipient })];
      if (note || status !== r.contact_status) {
        stmts.push(
          db.prepare('INSERT INTO comm_log (artist_id, event_id, channel, direction, recipient, template, note, admin_email, created_at) VALUES (?,?,?,?,?,NULL,?,?,?)')
            .bind(r.id, e.id, channel, direction, recipient, note || `Status: ${CONTACT_LABELS[status]}`, actor, t),
        );
      }
      await db.batch(stmts);
      return redirect(back(path, 'Communication saved.'));
    }
    case 'video': {
      const status = f('video_status') === 'broken' ? 'broken' : 'ok';
      const note = f('note').slice(0, 500);
      await db.batch([
        db.prepare('UPDATE artist_profiles SET video_status = ?, video_checked_at = ? WHERE artist_id = ?').bind(status, t, r.id),
        log('artist.video_status', { status, note }),
      ]);
      if (status === 'broken') {
        a.ctx.waitUntil(
          (async () => {
            const fresh = await getArtist(db, e.id, r.id);
            if (fresh) await notifyArtist(env, e, fresh, 'video_unavailable', now, { message: note });
          })().catch((err) => console.error(err)),
        );
        return redirect(back(path, 'Video marked unavailable. The artist was emailed (if they gave an address). Copy the "Video unavailable" Messenger message below.'));
      }
      return redirect(back(path, 'Video marked OK.'));
    }
    case 'pending-video': {
      if (!r.pending_video_url) return redirect(back(path, undefined, 'No replacement video.'));
      if (f('decision') === 'accept') {
        let title: string | null = null;
        const vs = 'ok';
        if (r.pending_video_platform === 'youtube') {
          const yt = await checkYouTube(r.pending_video_url);
          if (yt.status === 'ok') title = yt.title || null;
        }
        await db.batch([
          db.prepare(
            `UPDATE artist_profiles SET video_platform = pending_video_platform, video_url = pending_video_url, video_id = pending_video_id, video_title = ?, video_status = ?, video_checked_at = ?,
              pending_video_platform = NULL, pending_video_url = NULL, pending_video_id = NULL, pending_video_at = NULL WHERE artist_id = ?`,
          ).bind(title, vs, t, r.id),
          log('artist.video_replacement_accept', { url: r.pending_video_url }),
        ]);
        return redirect(back(path, 'Replacement video accepted and published.'));
      }
      await db.batch([
        db.prepare('UPDATE artist_profiles SET pending_video_platform = NULL, pending_video_url = NULL, pending_video_id = NULL, pending_video_at = NULL WHERE artist_id = ?').bind(r.id),
        log('artist.video_replacement_reject', { url: r.pending_video_url }),
      ]);
      return redirect(back(path, 'Replacement rejected. Ask the artist (via Messenger) for another link.'));
    }
    case 'reset-link': {
      const version = r.token_version + 1;
      const token = await statusToken(env, r.id, version);
      await db.batch([
        db.prepare('UPDATE artists SET token_version = ?, status_token_hash = ?, updated_at = ? WHERE id = ?').bind(version, await statusTokenHash(token), t, r.id),
        log('artist.reset_status_link'),
      ]);
      return redirect(back(path, 'New private status link created. Send it to the artist via Messenger.'));
    }
    case 'profile': {
      const hide = f('hide_city') ? 1 : 0;
      await db.batch([db.prepare('UPDATE artist_profiles SET hide_city = ? WHERE artist_id = ?').bind(hide, r.id), log('artist.profile', { hide_city: hide })]);
      return redirect(back(path, 'Saved.'));
    }
  }
  return redirect(back(path, undefined, 'Unknown action.'));
}

// ---------- Admin JSON API (communication logging, preview card upload, event creation) ----------

async function adminApi(a: AdminCtx, segs: string[]): Promise<Response> {
  const db = a.env.DB;
  if (segs[0] === '_new' && segs[1] === 'create' && a.req.method === 'POST') {
    if (!isSuperAdmin(a.admin)) return forbidden(a);
    const f = await formFields(a.req);
    const id = f('id');
    if (!/^[a-z0-9-]{3,40}$/.test(id)) return redirect(back('/admin', undefined, 'Invalid event id.'));
    if (await getEvent(db, id)) return redirect(back('/admin', undefined, 'That event id already exists.'));
    const src = await getEvent(db, f('copy_from'));
    const t = iso(a.now);
    const cfg: EventConfig = withDefaults({ ...(src?.config || {}), facebook_page_url: src?.config.facebook_page_url || '', messenger_url: src?.config.messenger_url || '' });
    await db.batch([
      db.prepare(
        `INSERT INTO events (id, name, short_name, city, country, venue, starts_at, timezone, utc_offset_minutes, status, id_prefix, reg_seq, config, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,'draft',?,0,?,?,?)`,
      ).bind(id, f('name'), f('short_name'), f('city'), f('country'), f('venue'), src?.starts_at || t, src?.timezone || 'Asia/Manila', src?.utc_offset_minutes ?? 480, f('id_prefix').toUpperCase(), JSON.stringify(cfg), t, t),
      ...(src?.prizes || []).map((p) => db.prepare('INSERT INTO prizes (event_id, rank, label, amount, currency) VALUES (?,?,?,?,?)').bind(id, p.rank, p.label, p.amount, p.currency)),
      auditStmt(db, { eventId: id, actor: a.admin.email, action: 'event.create', entity: 'event', entityId: id, detail: { copyFrom: src?.id || null } }, a.now),
    ]);
    return redirect(`/admin/e/${id}/settings?ok=${encodeURIComponent('Draft event created. Configure it below.')}`);
  }

  const [eventId, kind, artistId, op] = segs;
  const e = await getEvent(db, eventId);
  if (!e || !can(a.admin, e.id, 'review') || kind !== 'a') return json({ error: 'Not authorised' }, 403);
  const r = await getArtist(db, e.id, artistId);
  if (!r) return json({ error: 'Not found' }, 404);
  if (a.req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  if (op === 'comm') {
    const body = await readJson<{ template?: string; recipient?: string }>(a.req);
    const template = String(body?.template || '').slice(0, 40);
    const recipient = body?.recipient === 'guardian' ? 'guardian' : 'artist';
    await db.batch([
      db.prepare("INSERT INTO comm_log (artist_id, event_id, channel, direction, recipient, template, note, admin_email, created_at) VALUES (?,?,'messenger','outbound',?,?,?,?,?)")
        .bind(r.id, e.id, recipient, template, 'Messenger template copied', a.admin.email, iso(a.now)),
      db.prepare("UPDATE artists SET contact_status = CASE WHEN contact_status = 'not_contacted' THEN 'awaiting_reply' ELSE contact_status END, updated_at = ? WHERE id = ?").bind(iso(a.now), r.id),
    ]);
    return json({ ok: true });
  }
  if (op === 'og') {
    if (r.status !== 'approved') return json({ error: 'Only approved artists have preview cards.' }, 409);
    const buf = new Uint8Array(await a.req.arrayBuffer());
    if (buf.length < 2000 || buf.length > 3 * 1024 * 1024 || buf[0] !== 0xff || buf[1] !== 0xd8) return json({ error: 'Invalid image.' }, 422);
    const key = `og/${e.id}/${r.id}-${Date.now()}.jpg`;
    await a.env.MEDIA.put(key, buf, { httpMetadata: { contentType: 'image/jpeg' } });
    await db.batch([
      db.prepare('UPDATE artist_profiles SET og_key = ? WHERE artist_id = ?').bind(key, r.id),
      auditStmt(db, { eventId: e.id, actor: a.admin.email, action: 'artist.og_card', entity: 'artist', entityId: r.id }, a.now),
    ]);
    a.ctx.waitUntil(facebookRescrape(a.env, publicArtistUrl(a.env, e.id, r.slug)));
    return json({ ok: true });
  }
  return json({ error: 'Unknown operation' }, 404);
}

// ---------- Settings ----------

async function settingsPage(a: AdminCtx, e: EventRec): Promise<Response> {
  const db = a.env.DB;
  const off = e.utc_offset_minutes;
  const c = e.config;
  if (a.req.method === 'POST') {
    const f = await formFields(a.req);
    const num = (k: string, d: number) => {
      const n = Number(f(k));
      return Number.isFinite(n) && f(k) !== '' ? n : d;
    };
    const bool = (k: string) => f(k) === 'on';
    const sched = (k: string, required = true) => {
      const v = f(k);
      if (!v) return required ? '' : null;
      return fromLocalInput(v, off) || '';
    };
    const next: EventConfig = withDefaults({
      ...c,
      facebook_page_url: f('facebook_page_url'),
      messenger_url: f('messenger_url'),
      page_inbox_url: f('page_inbox_url'),
      recruitment_url: f('recruitment_url') || c.recruitment_url,
      registration_opens: sched('registration_opens', false),
      registration_closes: sched('registration_closes'),
      correction_closes: sched('correction_closes'),
      voting_opens: sched('voting_opens'),
      voting_closes: sched('voting_closes'),
      timezone_label: f('timezone_label') || c.timezone_label,
      age_reference_date: /^\d{4}-\d{2}-\d{2}$/.test(f('age_reference_date')) ? f('age_reference_date') : c.age_reference_date,
      min_age: num('min_age', c.min_age),
      max_age: num('max_age', c.max_age),
      group_max_members: num('group_max_members', c.group_max_members),
      video_max_minutes: num('video_max_minutes', c.video_max_minutes),
      categories: f('categories').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 30),
      public_finalists: num('public_finalists', c.public_finalists),
      judge_finalists: num('judge_finalists', c.judge_finalists),
      late_approval_joins_voting: bool('late_approval_joins_voting'),
      show_public_counts: bool('show_public_counts'),
      email_voting_enabled: bool('email_voting_enabled'),
      facebook_voting_enabled: bool('facebook_voting_enabled'),
      sms_fallback_enabled: false,
      require_distinct_confirmer: bool('require_distinct_confirmer'),
      ip_votes_per_hour_flag: num('ip_votes_per_hour_flag', c.ip_votes_per_hour_flag),
      device_voters_flag: num('device_voters_flag', c.device_voters_flag),
      consent_version: f('consent_version') || c.consent_version,
      safeguarding_note: f('safeguarding_note') || c.safeguarding_note,
    });
    const errors = validateConfig(next);
    const startsAt = fromLocalInput(f('starts_at'), off);
    if (!startsAt) errors.push('Live event date/time is invalid.');
    const status = ['draft', 'active', 'archived'].includes(f('status')) ? f('status') : e.status;
    if (e.results_locked_at && (next.voting_closes !== c.voting_closes || next.voting_opens !== c.voting_opens)) errors.push('Voting times cannot change after results are locked.');
    const prizeStmts = [];
    for (let i = 1; i <= 5; i++) {
      const label = f(`prize_label_${i}`);
      const amount = Number(f(`prize_amount_${i}`).replace(/[^\d]/g, ''));
      if (label && amount > 0) prizeStmts.push({ rank: i, label: label.slice(0, 40), amount });
    }
    if (!prizeStmts.length) errors.push('At least one prize is required.');
    if (errors.length) return adminPage(a, e, 'Settings', settingsForm(a, e, next), { error: errors.join(' ') });
    const t = iso(a.now);
    await db.batch([
      db.prepare('UPDATE events SET name = ?, short_name = ?, venue = ?, city = ?, starts_at = ?, status = ?, config = ?, updated_at = ? WHERE id = ?').bind(
        f('name') || e.name, f('short_name') || e.short_name, f('venue') || e.venue, f('city') || e.city, startsAt, status, JSON.stringify(next), t, e.id,
      ),
      db.prepare('DELETE FROM prizes WHERE event_id = ?').bind(e.id),
      ...prizeStmts.map((p) => db.prepare("INSERT INTO prizes (event_id, rank, label, amount, currency) VALUES (?,?,?,?,'PHP')").bind(e.id, p.rank, p.label, p.amount)),
      auditStmt(db, { eventId: e.id, actor: a.admin.email, action: 'event.settings', entity: 'event', entityId: e.id, detail: { before: c, after: next, prizes: prizeStmts, status } }, a.now),
    ]);
    return redirect(`/admin/e/${e.id}/settings?ok=${encodeURIComponent('Settings saved.')}`);
  }
  return adminPage(a, e, 'Settings', settingsForm(a, e, c), flashFrom(a));
}

function settingsForm(a: AdminCtx, e: EventRec, c: EventConfig): Raw {
  const off = e.utc_offset_minutes;
  const dt = (k: keyof EventConfig, label: string, required = true) =>
    html`<label>${label}<input type="datetime-local" name="${k}" value="${toLocalInput(c[k] as string | null, off)}" ${required ? raw('required') : ''}></label>`;
  const cb = (k: keyof EventConfig, label: string) => html`<label class="check-row"><input type="checkbox" name="${k}" ${c[k] ? raw('checked') : ''}><span>${label}</span></label>`;
  const n = (k: keyof EventConfig, label: string) => html`<label>${label}<input type="number" name="${k}" value="${String(c[k])}" min="0"></label>`;
  const prizes = [1, 2, 3, 4, 5].map((i) => {
    const p = e.prizes.find((x) => x.rank === i);
    return html`<div class="form-grid two"><label>Prize ${i} label<input name="prize_label_${i}" value="${p?.label || ''}"></label><label>Amount (PHP)<input name="prize_amount_${i}" inputmode="numeric" value="${p ? String(p.amount) : ''}"></label></div>`;
  });
  return html`<h1>${e.name}: Settings</h1>
<form method="post" class="settings stack">
<fieldset class="form-section"><legend>Facebook &amp; Messenger</legend>
  <p class="hint">Shown on registration confirmations, artist pages, the recruitment page and every message template. Following the page is encouraged but never required.</p>
  <label>Official Facebook page URL<input name="facebook_page_url" type="url" value="${c.facebook_page_url}" placeholder="https://www.facebook.com/lightthemic"></label>
  <label>Messenger URL<input name="messenger_url" type="url" value="${c.messenger_url}" placeholder="https://m.me/lightthemic"></label>
  <label>Page inbox URL (for admins)<input name="page_inbox_url" type="url" value="${c.page_inbox_url}"></label>
  <label>Recruitment page URL<input name="recruitment_url" type="url" value="${c.recruitment_url}"></label>
</fieldset>
<fieldset class="form-section"><legend>Event</legend>
  <label>Name<input name="name" value="${e.name}" required></label>
  <label>Short name<input name="short_name" value="${e.short_name}" required></label>
  <label>City<input name="city" value="${e.city}" required></label>
  <label>Venue<input name="venue" value="${e.venue}" required></label>
  <label>Live event (local time)<input type="datetime-local" name="starts_at" value="${toLocalInput(e.starts_at, off)}" required></label>
  <label>Status<select name="status">${['draft', 'active', 'archived'].map((s) => html`<option ${s === e.status ? raw('selected') : ''}>${s}</option>`)}</select></label>
</fieldset>
<fieldset class="form-section"><legend>Schedule (local time, ${c.timezone_label})</legend>
  <p class="hint">Registration and voting open and close automatically at these times.</p>
  ${dt('registration_opens', 'Registration opens (blank = open now)', false)}
  ${dt('registration_closes', 'Registration & video links close')}
  ${dt('correction_closes', 'Artist corrections close')}
  ${dt('voting_opens', 'Public voting opens')}
  ${dt('voting_closes', 'Public voting closes')}
  <label>Time zone label<input name="timezone_label" value="${c.timezone_label}"></label>
</fieldset>
<fieldset class="form-section"><legend>Eligibility &amp; videos</legend>
  <label>Ages are calculated on<input type="date" name="age_reference_date" value="${c.age_reference_date}"></label>
  ${n('min_age', 'Minimum age')}${n('max_age', 'Maximum age')}
  ${n('group_max_members', 'Maximum group size (performers)')}${n('video_max_minutes', 'Maximum video length (minutes)')}
  <label>Categories (one per line)<textarea name="categories" rows="6">${c.categories.join('\n')}</textarea></label>
</fieldset>
<fieldset class="form-section"><legend>Voting</legend>
  ${cb('email_voting_enabled', 'Verified email voting')}
  ${cb('facebook_voting_enabled', 'Facebook Login voting (requires Meta app credentials)')}
  <p class="hint">SMS verification is disabled.</p>
  ${cb('show_public_counts', 'Show vote counts publicly')}
  ${n('ip_votes_per_hour_flag', 'Hold for review: votes per network per hour')}
  ${n('device_voters_flag', 'Hold for review: distinct voters on one device')}
  <p class="hint">Policy: one verified vote per voter per ${c.timezone_label} calendar day across the whole competition.</p>
</fieldset>
<fieldset class="form-section"><legend>Finalists</legend>
  ${n('public_finalists', 'Finalists chosen by public vote')}${n('judge_finalists', 'Finalists chosen by judges')}
  ${cb('require_distinct_confirmer', 'Finalists must be confirmed by a different admin than the one who proposed them')}
  ${cb('late_approval_joins_voting', 'Allow approvals after voting begins (off = no contestant may join after voting begins)')}
  <p class="hint">Ties at the public-vote cut-off are resolved by the ministry judging panel.</p>
</fieldset>
<fieldset class="form-section"><legend>Prizes</legend>${prizes}</fieldset>
<fieldset class="form-section"><legend>Safeguarding &amp; consent</legend>
  <label>Safeguarding note (shown to admins for under-18 participants)<textarea name="safeguarding_note" rows="4">${c.safeguarding_note}</textarea></label>
  <label>Consent text version<input name="consent_version" value="${c.consent_version}"></label>
</fieldset>
<button class="btn btn-primary btn-xl" type="submit">Save settings</button>
</form>`;
}

// ---------- Users & roles ----------

async function usersPage(a: AdminCtx): Promise<Response> {
  const db = a.env.DB;
  const t = iso(a.now);
  if (a.req.method === 'POST') {
    const f = await formFields(a.req);
    const op = f('op');
    const email = f('email').toLowerCase();
    if (op === 'add') {
      const role = f('role') as Role;
      const ev = f('event_id');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !['super_admin', 'event_admin', 'judge'].includes(role) || !ev) return redirect(back('/admin/users', undefined, 'Please fill in all fields.'));
      if (role === 'super_admin' && ev !== '*') return redirect(back('/admin/users', undefined, 'Super admins apply to all events (*).'));
      await db.batch([
        db.prepare('INSERT INTO admin_users (email, name, active, created_at) VALUES (?,?,1,?) ON CONFLICT(email) DO UPDATE SET name = excluded.name, active = 1').bind(email, f('name') || email, t),
        db.prepare('INSERT INTO role_assignments (email, event_id, role, notify_new, created_at) VALUES (?,?,?,?,?) ON CONFLICT(email, event_id, role) DO UPDATE SET notify_new = excluded.notify_new').bind(email, ev, role, f('notify_new') === 'on' ? 1 : 0, t),
        auditStmt(db, { eventId: ev === '*' ? null : ev, actor: a.admin.email, action: 'user.role_add', entity: 'admin_user', entityId: email, detail: { role, event: ev } }, a.now),
      ]);
      return redirect(back('/admin/users', `Added ${role} for ${email}. Also add this email to the Cloudflare Access policy.`));
    }
    if (op === 'remove') {
      if (email === a.admin.email && f('role') === 'super_admin') return redirect(back('/admin/users', undefined, 'You cannot remove your own super admin role.'));
      await db.batch([
        db.prepare('DELETE FROM role_assignments WHERE email = ? AND event_id = ? AND role = ?').bind(email, f('event_id'), f('role')),
        auditStmt(db, { eventId: f('event_id') === '*' ? null : f('event_id'), actor: a.admin.email, action: 'user.role_remove', entity: 'admin_user', entityId: email, detail: { role: f('role'), event: f('event_id') } }, a.now),
      ]);
      return redirect(back('/admin/users', 'Role removed.'));
    }
    if (op === 'deactivate') {
      if (email === a.admin.email) return redirect(back('/admin/users', undefined, 'You cannot deactivate yourself.'));
      await db.batch([db.prepare('UPDATE admin_users SET active = 0 WHERE email = ?').bind(email), auditStmt(db, { eventId: null, actor: a.admin.email, action: 'user.deactivate', entity: 'admin_user', entityId: email }, a.now)]);
      return redirect(back('/admin/users', 'User deactivated.'));
    }
  }
  const users = await db.prepare('SELECT u.email, u.name, u.active, r.event_id, r.role, r.notify_new FROM admin_users u LEFT JOIN role_assignments r ON r.email = u.email ORDER BY u.email').all<Record<string, string | number | null>>();
  const events = await listEvents(db);
  return adminPage(
    a,
    null,
    'Users',
    html`<h1>Administrators, event admins &amp; judges</h1>
<p class="hint">Local administrators (event admins) and judges can only see the events they are assigned to. Every person must also be allowed in the Cloudflare Access policy.</p>
<table class="table"><thead><tr><th>Email</th><th>Name</th><th>Event</th><th>Role</th><th>Alerts</th><th></th></tr></thead><tbody>
${users.results.map(
  (u) => html`<tr class="${u.active ? '' : 'muted'}"><td>${u.email}</td><td>${u.name}</td><td>${u.event_id || '—'}</td><td>${u.role || '—'}</td><td>${u.notify_new ? 'yes' : ''}</td><td>
  ${u.role ? html`<form method="post" class="inline-form"><input type="hidden" name="op" value="remove"><input type="hidden" name="email" value="${u.email}"><input type="hidden" name="event_id" value="${u.event_id}"><input type="hidden" name="role" value="${u.role}"><button class="btn btn-link small" data-confirm="Remove this role?">Remove role</button></form>` : ''}
  ${u.active ? html`<form method="post" class="inline-form"><input type="hidden" name="op" value="deactivate"><input type="hidden" name="email" value="${u.email}"><button class="btn btn-link small" data-confirm="Deactivate this user?">Deactivate</button></form>` : ''}
  </td></tr>`,
)}
</tbody></table>
<form method="post" class="form-section stack"><h2>Add a person</h2><input type="hidden" name="op" value="add">
<label>Email (as used to sign in)<input name="email" type="email" required></label>
<label>Name<input name="name" required></label>
<label>Role<select name="role"><option value="event_admin">Event admin (local administrator)</option><option value="judge">Judge</option><option value="super_admin">Super admin (all events)</option></select></label>
<label>Event<select name="event_id">${events.map((e) => html`<option value="${e.id}">${e.name}</option>`)}<option value="*">* All events (super admin only)</option></select></label>
<label class="check-row"><input type="checkbox" name="notify_new" checked><span>Email them when a new application arrives</span></label>
<button class="btn btn-primary">Add</button></form>`,
    flashFrom(a),
  );
}

// ---------- Export ----------

async function exportPage(a: AdminCtx, e: EventRec, file: string | undefined): Promise<Response> {
  const db = a.env.DB;
  if (file) {
    await audit(db, { eventId: e.id, actor: a.admin.email, action: 'export', entity: 'export', entityId: file, ipHash: await ipHash(a.env, a.req) }, a.now);
    if (file === 'artists.csv') {
      const r = await db.prepare(
        `SELECT a.reg_number, p.stage_name, p.category, a.status, a.contact_status, a.contact_name, a.date_of_birth, a.age_at_event, a.is_group,
          (SELECT COUNT(*) FROM group_members m WHERE m.artist_id = a.id) + 1 AS performers,
          a.city, a.country, a.church, a.mobile, a.email, a.facebook_contact, a.guardian_required,
          (SELECT group_concat(g.guardian_name || ' (' || g.relationship || ', ' || g.mobile || ', ' || CASE WHEN g.verified_at IS NULL THEN 'UNVERIFIED' ELSE 'verified' END || ')', '; ') FROM guardians g WHERE g.artist_id = a.id) AS guardians,
          p.video_platform, p.video_url, p.video_status, a.announcements_opt_in, a.created_at, a.approved_at, a.status_message
         FROM artists a JOIN artist_profiles p ON p.artist_id = a.id WHERE a.event_id = ? ORDER BY a.reg_number`,
      ).bind(e.id).all<Record<string, string | number | null>>();
      const cols = ['reg_number', 'stage_name', 'category', 'status', 'contact_status', 'contact_name', 'date_of_birth', 'age_at_event', 'is_group', 'performers', 'city', 'country', 'church', 'mobile', 'email', 'facebook_contact', 'guardian_required', 'guardians', 'video_platform', 'video_url', 'video_status', 'announcements_opt_in', 'created_at', 'approved_at', 'status_message'];
      return csvResponse(`${e.id}-artists.csv`, csv([cols, ...r.results.map((x) => cols.map((k) => x[k]))]));
    }
    if (file === 'announcements.csv') {
      const r = await db.prepare("SELECT a.contact_name, p.stage_name, a.facebook_contact, a.mobile, a.email, a.announcements_opt_in_at FROM artists a JOIN artist_profiles p ON p.artist_id = a.id WHERE a.event_id = ? AND a.announcements_opt_in = 1 ORDER BY a.contact_name").bind(e.id).all<Record<string, string>>();
      const cols = ['contact_name', 'stage_name', 'facebook_contact', 'mobile', 'email', 'announcements_opt_in_at'];
      return csvResponse(`${e.id}-announcement-optins.csv`, csv([cols, ...r.results.map((x) => cols.map((k) => x[k]))]));
    }
    if (file === 'votes.csv') {
      const r = await db.prepare(
        `SELECT a.reg_number, p.stage_name, SUM(v.status = 'counted') AS counted, SUM(v.status = 'pending_review') AS pending, SUM(v.status = 'invalidated') AS invalidated
         FROM artists a JOIN artist_profiles p ON p.artist_id = a.id LEFT JOIN votes v ON v.artist_id = a.id AND v.event_id = a.event_id
         WHERE a.event_id = ? AND a.status = 'approved' GROUP BY a.id ORDER BY counted DESC`,
      ).bind(e.id).all<Record<string, string | number>>();
      const cols = ['reg_number', 'stage_name', 'counted', 'pending', 'invalidated'];
      return csvResponse(`${e.id}-vote-totals.csv`, csv([cols, ...r.results.map((x) => cols.map((k) => x[k] ?? 0))]));
    }
    if (file === 'communications.csv') {
      const r = await db.prepare('SELECT a.reg_number, p.stage_name, c.channel, c.direction, c.recipient, c.template, c.note, c.admin_email, c.created_at FROM comm_log c JOIN artists a ON a.id = c.artist_id JOIN artist_profiles p ON p.artist_id = a.id WHERE c.event_id = ? ORDER BY c.id').bind(e.id).all<Record<string, string>>();
      const cols = ['reg_number', 'stage_name', 'channel', 'direction', 'recipient', 'template', 'note', 'admin_email', 'created_at'];
      return csvResponse(`${e.id}-communications.csv`, csv([cols, ...r.results.map((x) => cols.map((k) => x[k]))]));
    }
    if (file === 'audit.csv') {
      const r = await db.prepare('SELECT created_at, actor, action, entity, entity_id, detail FROM audit_log WHERE event_id = ? ORDER BY id').bind(e.id).all<Record<string, string>>();
      const cols = ['created_at', 'actor', 'action', 'entity', 'entity_id', 'detail'];
      return csvResponse(`${e.id}-audit.csv`, csv([cols, ...r.results.map((x) => cols.map((k) => x[k]))]));
    }
    return forbidden(a, 'Unknown export.');
  }
  return adminPage(
    a,
    e,
    'Export',
    html`<h1>Data export</h1><p class="hint">Exports contain private participant information. Store them securely and delete them when no longer needed. Every export is recorded in the audit log.</p>
<ul class="list">
<li><a href="/admin/e/${e.id}/export/artists.csv">All applications (private details)</a></li>
<li><a href="/admin/e/${e.id}/export/announcements.csv">Ministry announcement opt-ins</a></li>
<li><a href="/admin/e/${e.id}/export/votes.csv">Vote totals per artist</a></li>
<li><a href="/admin/e/${e.id}/export/communications.csv">Communication log</a></li>
<li><a href="/admin/e/${e.id}/export/audit.csv">Audit log</a></li>
</ul>`,
  );
}

// ---------- Audit ----------

async function auditPage(a: AdminCtx, e: EventRec): Promise<Response> {
  const r = await a.env.DB.prepare('SELECT created_at, actor, action, entity, entity_id, detail FROM audit_log WHERE event_id = ? ORDER BY id DESC LIMIT 300').bind(e.id).all<Record<string, string>>();
  return adminPage(
    a,
    e,
    'Audit log',
    html`<h1>Audit log</h1><p class="hint">Latest 300 entries. Use Export for the full log.</p>
<table class="table small"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th></tr></thead><tbody>
${r.results.map((x) => html`<tr><td>${localTime(e, x.created_at)}</td><td>${x.actor}</td><td>${x.action}</td><td>${x.entity || ''} ${x.entity_id ? x.entity_id.slice(0, 12) : ''}</td></tr>`)}
</tbody></table>`,
  );
}

// ---------- Recruitment promo generator ----------

async function promoPage(a: AdminCtx, e: EventRec): Promise<Response> {
  const off = e.utc_offset_minutes;
  const grand = e.prizes[0];
  const data = {
    eventName: e.name,
    shortName: e.short_name,
    city: e.city,
    dateLine: formatLocal(e.starts_at, off, e.config.timezone_label),
    venue: e.venue,
    grandPrize: grand ? money(grand.amount, grand.currency) : '',
    totalPrizes: money(e.prizes.reduce((s, p) => s + p.amount, 0)),
    prizes: e.prizes.map((p) => ({ label: p.label, amount: money(p.amount, p.currency) })),
    votingLine: `Public voting ${formatShort(e.config.voting_opens, off)} – ${formatShort(e.config.voting_closes, off)} ${e.config.timezone_label}`,
    registerLine: `Register by ${formatShort(e.config.registration_closes, off)} ${e.config.timezone_label}`,
    recruitmentUrl: e.config.recruitment_url,
    ages: `${e.config.min_age}–${e.config.max_age}`,
    finalistsLine: `${e.config.public_finalists + e.config.judge_finalists} finalists perform live`,
    artist: null,
  };
  return adminPage(
    a,
    e,
    'Promotional materials',
    html`<h1>Recruitment graphics</h1>
<p class="hint">Generated from this event's settings (dates, venue, prizes) with a QR code to <b>${e.config.recruitment_url}</b>. Every QR code is decoded and verified before download. Test-scan one with a phone before printing.</p>
<label>Background photo (optional)<input type="file" accept="image/*" data-promo-bg></label>
<div class="promo-buttons">
  <button class="btn btn-primary" type="button" data-promo="recruit-post">Facebook post 1080×1350</button>
  <button class="btn btn-primary" type="button" data-promo="recruit-story">Facebook Story 1080×1920</button>
  <button class="btn btn-primary" type="button" data-promo="recruit-banner">Website / link banner 1200×630</button>
  <button class="btn btn-primary" type="button" data-promo="recruit-flyer">Printable A4 flyer (300 dpi)</button>
  <button class="btn btn-outline" type="button" data-promo="recruit-qr">Recruitment QR code</button>
</div>
<p class="promo-status" data-promo-status role="status" aria-live="polite"></p>
<canvas class="promo-preview" data-promo-preview width="10" height="10" aria-hidden="true"></canvas>
${jsonScript('promo-data', data)}`,
    { scripts: ['/static/vendor/qrcode.js', '/static/vendor/jsQR.js', '/static/js/promo.js'] },
  );
}
