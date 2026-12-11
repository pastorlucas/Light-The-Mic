// Admin: event settings, the pre-opening check and opening an event.
import { finalistCount, validateConfig, withDefaults, type EventConfig } from '../lib/config.ts';
import { randomToken } from '../lib/crypto.ts';
import { auditStmt, type EventRec, type Prize } from '../lib/db.ts';
import { html, money, raw, simpleText, type Raw } from '../lib/html.ts';
import { redirect } from '../lib/http.ts';
import { eventCurrency, recruitmentUrl, setupProblems } from '../lib/setup.ts';
import { formatLocal, formatLocalDate, fromLocalInput, iso, isTimeZone, offsetAt, offsetLabel, phaseAt, toLocalInput, type Zone } from '../lib/time.ts';
import { totalMoney } from '../lib/ui.ts';
import { adminPage, back, flashFrom, formAll, formFields, type AdminCtx } from './admin-shared.ts';

const MAX_PRIZES = 5;
const MAX_RULES = 20000;

export const TIMEZONE_ERROR = 'The time zone must be a Region/City name such as Asia/Manila, Africa/Nairobi or America/New_York.';

/** Suggestions only: every IANA time zone name is accepted. */
export function timezoneList(): Raw {
  const names = [
    'Asia/Manila', 'Asia/Singapore', 'Asia/Hong_Kong', 'Asia/Seoul', 'Asia/Tokyo', 'Asia/Jakarta', 'Asia/Bangkok', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Riyadh',
    'Australia/Sydney', 'Australia/Perth', 'Pacific/Auckland', 'Pacific/Honolulu',
    'Africa/Nairobi', 'Africa/Lagos', 'Africa/Accra', 'Africa/Johannesburg',
    'Europe/London', 'Europe/Paris', 'Europe/Rome', 'Europe/Madrid',
    'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Toronto', 'America/Vancouver', 'America/Mexico_City', 'America/Sao_Paulo',
  ];
  return html`<datalist id="timezones">${names.map((n) => html`<option value="${n}">`)}</datalist>`;
}

/** Registration numbers are unique across all events, so every event needs its own prefix. */
export async function prefixProblem(a: AdminCtx, eventId: string, prefix: string): Promise<string | null> {
  if (!/^[A-Z0-9-]{3,16}$/.test(prefix)) return 'The registration number prefix must be 3 to 16 capital letters, numbers or dashes.';
  const other = await a.env.DB.prepare('SELECT name FROM events WHERE id != ? AND upper(id_prefix) = ?').bind(eventId, prefix).first<{ name: string }>();
  return other ? `The registration number prefix ${prefix} is already used by ${other.name}. Please choose a different one.` : null;
}

// ---------- Settings ----------

export async function settingsPage(a: AdminCtx, e: EventRec): Promise<Response> {
  const c = e.config;
  if (a.req.method !== 'POST') return adminPage(a, e, 'Settings', settingsForm(e, e.status, c.settings_version), flashFrom(a));

  const db = a.env.DB;
  const form = await formAll(a.req);
  const errors: string[] = [];
  const f = (k: string) => {
    const v = form.get(k);
    return typeof v === 'string' ? v.trim() : '';
  };
  // A field that is missing from the form keeps its stored value; a field that was emptied is cleared.
  const txt = (k: string, stored: string) => (form.has(k) ? f(k) : stored);
  const num = (k: keyof EventConfig, label: string) => {
    if (!form.has(k)) return c[k] as number;
    const n = Number(f(k) || 0);
    if (Number.isInteger(n) && n >= 0) return n;
    errors.push(`${label} must be a whole number.`);
    return c[k] as number;
  };
  const bool = (k: string) => f(k) === 'on';

  // Every time on the form is local time in the time zone typed on the same form.
  const timezone = txt('timezone', e.timezone);
  const zone: Zone = isTimeZone(timezone) ? timezone : e.zone;
  if (timezone && !isTimeZone(timezone)) errors.push(TIMEZONE_ERROR);
  const time = (k: string, stored: string, label: string) => {
    if (!form.has(k)) return stored;
    if (!f(k)) return '';
    const v = fromLocalInput(f(k), zone);
    if (!v) errors.push(`${label} is not a valid date and time.`);
    return v || stored;
  };
  const ageDate = txt('age_reference_date', c.age_reference_date);
  if (ageDate && (!/^\d{4}-\d{2}-\d{2}$/.test(ageDate) || Number.isNaN(Date.parse(ageDate)))) errors.push('The date on which ages are calculated is not valid.');

  const currency = txt('currency', eventCurrency(e)).toUpperCase();
  const next: EventConfig = withDefaults({
    ...c,
    facebook_page_url: txt('facebook_page_url', c.facebook_page_url),
    messenger_url: txt('messenger_url', c.messenger_url),
    page_inbox_url: txt('page_inbox_url', c.page_inbox_url),
    recruitment_url: txt('recruitment_url', c.recruitment_url),
    registration_opens: time('registration_opens', c.registration_opens || '', 'Registration opening time') || null,
    registration_closes: time('registration_closes', c.registration_closes, 'Registration closing time'),
    correction_closes: time('correction_closes', c.correction_closes, 'Corrections closing time'),
    voting_opens: time('voting_opens', c.voting_opens, 'Voting opening time'),
    voting_closes: time('voting_closes', c.voting_closes, 'Voting closing time'),
    timezone_label: txt('timezone_label', c.timezone_label),
    age_reference_date: ageDate,
    min_age: num('min_age', 'Minimum age'),
    max_age: num('max_age', 'Maximum age'),
    group_max_members: num('group_max_members', 'Maximum group size'),
    video_max_minutes: num('video_max_minutes', 'Maximum video length'),
    categories: form.has('categories') ? f('categories').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 30) : c.categories,
    eligibility_note: txt('eligibility_note', c.eligibility_note),
    rules: txt('rules', c.rules),
    public_finalists: num('public_finalists', 'Finalists chosen by public vote'),
    judge_finalists: num('judge_finalists', 'Finalists chosen by judges'),
    late_approval_joins_voting: bool('late_approval_joins_voting'),
    show_public_counts: bool('show_public_counts'),
    email_voting_enabled: bool('email_voting_enabled'),
    facebook_voting_enabled: bool('facebook_voting_enabled'),
    sms_fallback_enabled: false,
    require_distinct_confirmer: bool('require_distinct_confirmer'),
    ip_votes_per_hour_flag: num('ip_votes_per_hour_flag', 'Votes per network per hour') || c.ip_votes_per_hour_flag,
    device_voters_flag: num('device_voters_flag', 'Voters on one device') || c.device_voters_flag,
    currency,
    promo_intro: txt('promo_intro', c.promo_intro),
    promo_headline: txt('promo_headline', c.promo_headline),
    promo_tagline: txt('promo_tagline', c.promo_tagline),
    listed: bool('listed'),
    consent_version: f('consent_version') || c.consent_version,
    safeguarding_note: f('safeguarding_note') || c.safeguarding_note,
  });
  errors.push(...validateConfig(next));
  if (next.rules.length > MAX_RULES) errors.push(`The rules are too long (${next.rules.length} characters; the limit is ${MAX_RULES}).`);

  // Prizes: whole amounts in the event's currency. "25,000" is fine; "25.50" is refused rather than misread.
  let prizes: Prize[] = [];
  if (form.has('prize_label_1')) {
    for (let i = 1; i <= MAX_PRIZES; i++) {
      const label = f(`prize_label_${i}`).slice(0, 40);
      const typed = f(`prize_amount_${i}`);
      if (!label && !typed) continue;
      const digits = typed.replace(/[\s,]/g, '');
      const amount = /^\d{1,12}$/.test(digits) ? Number(digits) : 0;
      if (!label || amount <= 0) errors.push(`Prize ${i} needs a label and a whole amount, without decimals or a currency symbol.`);
      prizes.push({ rank: i, label, amount, currency });
    }
  } else {
    prizes = e.prizes.map((p) => ({ ...p, currency }));
  }

  const prefix = txt('id_prefix', e.id_prefix).toUpperCase();
  if (prefix !== e.id_prefix) {
    const problem = e.reg_seq > 0 ? 'The registration number prefix cannot change after the first registration.' : await prefixProblem(a, e.id, prefix);
    if (problem) errors.push(problem);
  }
  if (timezone !== e.timezone && (await db.prepare('SELECT 1 FROM votes WHERE event_id = ? LIMIT 1').bind(e.id).first())) {
    errors.push('The time zone cannot change after voting has begun, because it decides when each voting day starts.');
  }
  if (e.results_locked_at && (next.voting_closes !== c.voting_closes || next.voting_opens !== c.voting_opens)) errors.push('Voting times cannot change after results are locked.');

  const wanted = ['draft', 'active', 'archived'].includes(f('status')) ? f('status') : e.status;
  const opening = wanted === 'active' && e.status !== 'active';
  const typed: EventRec = {
    ...e,
    name: txt('name', e.name), short_name: txt('short_name', e.short_name), city: txt('city', e.city), country: txt('country', e.country), venue: txt('venue', e.venue),
    starts_at: time('starts_at', e.starts_at, 'Live event date and time'),
    timezone, zone, id_prefix: prefix, config: next, prizes,
  };
  if (!typed.name || !typed.short_name) errors.push('The event needs a name and a short name.');
  if (e.status === 'active' && wanted === 'active') {
    const missing = setupProblems(typed);
    if (missing.length) errors.push(`This event is open, so these cannot be empty: ${missing.join('; ')}.`);
  }

  // The form carries the version it was opened with. If the settings have changed since, saving would undo that change.
  const version = f('settings_version');
  const refuse = (message: string) => adminPage(a, e, 'Settings', settingsForm(typed, wanted, version), { error: `Nothing was saved. ${message}` });
  const STALE = 'These settings were changed in another tab or by another person after you opened this page. What you typed is still shown below. Copy anything you need, then open Settings again from the menu.';
  if (version !== c.settings_version) return refuse([STALE, ...errors].join(' '));
  if (errors.length) return refuse(errors.join(' '));

  const t = iso(a.now);
  next.settings_version = randomToken(9);
  // The version is checked again inside the same atomic batch, in case two people save at the same moment.
  const saved = { sql: "EXISTS (SELECT 1 FROM events WHERE id = ? AND json_extract(config, '$.settings_version') = ?)", values: [e.id, next.settings_version] };
  const status = opening ? e.status : wanted; // opening happens only on the review page
  const [update] = await db.batch([
    db.prepare(
      `UPDATE events SET name = ?, short_name = ?, city = ?, country = ?, venue = ?, starts_at = ?, timezone = ?, utc_offset_minutes = ?,
         id_prefix = CASE WHEN reg_seq = 0 THEN ? ELSE id_prefix END, status = ?, config = ?, updated_at = ?
       WHERE id = ? AND COALESCE(json_extract(config, '$.settings_version'), '') = ? RETURNING id`,
    ).bind(
      typed.name, typed.short_name, typed.city, typed.country, typed.venue, typed.starts_at, timezone, offsetAt(Date.parse(typed.starts_at) || a.now, zone),
      prefix, status, JSON.stringify(next), t, e.id, version,
    ),
    db.prepare(`DELETE FROM prizes WHERE event_id = ? AND ${saved.sql}`).bind(e.id, ...saved.values),
    ...prizes.map((p) =>
      db.prepare(`INSERT INTO prizes (event_id, rank, label, amount, currency) SELECT ?,?,?,?,? WHERE ${saved.sql}`).bind(e.id, p.rank, p.label, p.amount, p.currency, ...saved.values),
    ),
    auditStmt(db, {
      eventId: e.id, actor: a.admin.email, action: 'event.settings', entity: 'event', entityId: e.id,
      detail: {
        before: { event: eventFields(e), config: c, prizes: e.prizes, status: e.status },
        after: { event: eventFields(typed), config: next, prizes, status },
      },
    }, a.now, saved),
  ]);
  if (!update.results.length) return refuse(STALE);
  if (opening) return redirect(`/admin/e/${e.id}/open?ok=${encodeURIComponent('Settings saved. The event is NOT open yet: check the details below first.')}`);
  return redirect(`/admin/e/${e.id}/settings?ok=${encodeURIComponent('Settings saved.')}`);
}

const eventFields = (e: EventRec) => ({
  name: e.name, short_name: e.short_name, city: e.city, country: e.country, venue: e.venue, starts_at: e.starts_at, timezone: e.timezone, id_prefix: e.id_prefix,
});

/** `e` holds the values to show: the stored ones, or everything that was typed when a save is refused. */
function settingsForm(e: EventRec, status: string, version: string): Raw {
  const c = e.config;
  const dt = (k: keyof EventConfig, label: string) =>
    html`<label>${label}<input type="datetime-local" name="${k}" value="${toLocalInput(c[k] as string | null, e.zone)}"></label>`;
  const cb = (k: keyof EventConfig, label: string) => html`<label class="check-row"><input type="checkbox" name="${k}" ${c[k] ? raw('checked') : ''}><span>${label}</span></label>`;
  const n = (k: keyof EventConfig, label: string) => html`<label>${label}<input type="number" name="${k}" value="${c[k] ? String(c[k]) : ''}" min="0"></label>`;
  const currency = eventCurrency(e);
  const prizes = Array.from({ length: MAX_PRIZES }, (_, i) => i + 1).map((i) => {
    const p = e.prizes.find((x) => x.rank === i);
    return html`<div class="form-grid two"><label>Prize ${i} label<input name="prize_label_${i}" value="${p?.label || ''}"></label><label>Amount${currency ? ` (${currency})` : ''}<input name="prize_amount_${i}" inputmode="numeric" value="${p?.amount ? String(p.amount) : ''}"></label></div>`;
  });
  const missing = setupProblems(e);
  return html`<h1>${e.name}: Settings</h1>
${missing.length ? html`<div class="notice warn"><strong>Still needed before this event can open:</strong> ${missing.join('; ')}.</div>` : ''}
${e.status === 'draft' && !missing.length ? html`<div class="notice"><a href="/admin/e/${e.id}/open">Review what the public will see, and open the event</a></div>` : ''}
<form method="post" class="settings stack">
<input type="hidden" name="settings_version" value="${version}">
<fieldset class="form-section"><legend>Event</legend>
  <label>Name<input name="name" value="${e.name}" required></label>
  <label>Short name<input name="short_name" value="${e.short_name}" required></label>
  <label>City<input name="city" value="${e.city}"></label>
  <label>Country<input name="country" value="${e.country}"></label>
  <label>Venue<input name="venue" value="${e.venue}"></label>
  <label>Registration number prefix<input name="id_prefix" value="${e.id_prefix}" maxlength="16" ${e.reg_seq > 0 ? raw('readonly') : ''}></label>
  <p class="hint">Numbers look like ${e.id_prefix}-0001. Every event needs its own prefix, and it is fixed after the first registration.</p>
  <label>Status<select name="status">${['draft', 'active', 'archived'].map((s) => html`<option ${s === status ? raw('selected') : ''}>${s}</option>`)}</select></label>
  <p class="hint">Choosing active on a closed event saves these settings and then shows a review page. Nothing opens until you confirm there.</p>
  ${cb('listed', 'List this event on the platform home page while it is active (leave off for private tests)')}
</fieldset>
<fieldset class="form-section"><legend>Schedule (local time${c.timezone_label ? `, ${c.timezone_label}` : ''})</legend>
  <p class="hint">All times are local time in the time zone below, including daylight saving time. If you change the time zone, the times you typed stay the same on the local clock. Registration and voting open and close automatically.</p>
  <label>Time zone (Region/City)<input name="timezone" list="timezones" value="${e.timezone}" placeholder="Region/City"></label>${timezoneList()}
  <label>Name shown after times (for example PHT or Eastern Time)<input name="timezone_label" value="${c.timezone_label}" maxlength="40"></label>
  ${dt('registration_opens', 'Registration opens (blank = when the event is opened)')}
  ${dt('registration_closes', 'Registration & video links close')}
  ${dt('correction_closes', 'Artist corrections close')}
  ${dt('voting_opens', 'Public voting opens')}
  ${dt('voting_closes', 'Public voting closes')}
  <label>Live event<input type="datetime-local" name="starts_at" value="${toLocalInput(e.starts_at, e.zone)}"></label>
</fieldset>
<fieldset class="form-section"><legend>Prizes</legend>
  <label>Currency (3-letter code, for example PHP, USD or KES)<input name="currency" value="${currency}" maxlength="3"></label>
  ${prizes}
</fieldset>
<fieldset class="form-section"><legend>Eligibility &amp; videos</legend>
  <label>Ages are calculated on<input type="date" name="age_reference_date" value="${c.age_reference_date}"></label>
  ${n('min_age', 'Minimum age')}${n('max_age', 'Maximum age')}
  <label>Other requirement, shown on the form and the rules page (optional)<input name="eligibility_note" value="${c.eligibility_note}" maxlength="300"></label>
  ${n('group_max_members', 'Maximum group size (performers)')}${n('video_max_minutes', 'Maximum video length (minutes)')}
  <label>Categories (one per line)<textarea name="categories" rows="6">${c.categories.join('\n')}</textarea></label>
</fieldset>
<fieldset class="form-section"><legend>Competition rules</legend>
  <p class="hint">Shown at /${e.id}/rules and linked from the registration form. Start a line with "# " for a heading or "- " for a list item. Check that dates, ages and prizes in the text match the settings on this page.</p>
  <label>Rules<textarea name="rules" rows="16" maxlength="${MAX_RULES}">${c.rules}</textarea></label>
</fieldset>
<fieldset class="form-section"><legend>Voting</legend>
  ${cb('email_voting_enabled', 'Verified email voting')}
  ${cb('facebook_voting_enabled', 'Facebook Login voting (requires Meta app credentials)')}
  <p class="hint">SMS verification is disabled.</p>
  ${cb('show_public_counts', 'Show vote counts publicly')}
  ${n('ip_votes_per_hour_flag', 'Hold for review: votes per network per hour')}
  ${n('device_voters_flag', 'Hold for review: distinct voters on one device')}
  <p class="hint">Policy: one verified vote per voter per local calendar day across the whole competition.</p>
</fieldset>
<fieldset class="form-section"><legend>Finalists</legend>
  ${n('public_finalists', 'Finalists chosen by public vote')}${n('judge_finalists', 'Finalists chosen by judges')}
  ${cb('require_distinct_confirmer', 'Finalists must be confirmed by a different admin than the one who proposed them')}
  ${cb('late_approval_joins_voting', 'Allow approvals after voting begins (off = no contestant may join after voting begins)')}
  <p class="hint">Ties at the public-vote cut-off are resolved by the ministry judging panel.</p>
</fieldset>
<fieldset class="form-section"><legend>Promotional text</legend>
  <p class="hint">Used on recruitment graphics, the registration page and link previews.</p>
  <label>First line<input name="promo_intro" value="${c.promo_intro}" maxlength="40"></label>
  <label>Headline<input name="promo_headline" value="${c.promo_headline}" maxlength="60"></label>
  <label>Tagline<input name="promo_tagline" value="${c.promo_tagline}" maxlength="80"></label>
  <label>Recruitment page URL (optional; blank = this event's registration page)<input name="recruitment_url" type="url" value="${c.recruitment_url}"></label>
</fieldset>
<fieldset class="form-section"><legend>Facebook &amp; Messenger</legend>
  <p class="hint">Shown on registration confirmations, artist pages, the recruitment page and every message template. Following the page is encouraged but never required.</p>
  <label>Official Facebook page URL<input name="facebook_page_url" type="url" value="${c.facebook_page_url}" placeholder="https://www.facebook.com/lightthemic"></label>
  <label>Messenger URL<input name="messenger_url" type="url" value="${c.messenger_url}" placeholder="https://m.me/lightthemic"></label>
  <label>Page inbox URL (for admins)<input name="page_inbox_url" type="url" value="${c.page_inbox_url}"></label>
</fieldset>
<fieldset class="form-section"><legend>Safeguarding &amp; consent</legend>
  <label>Safeguarding note (shown to admins for under-18 participants)<textarea name="safeguarding_note" rows="4">${c.safeguarding_note}</textarea></label>
  <label>Consent text version<input name="consent_version" value="${c.consent_version}"></label>
</fieldset>
<button class="btn btn-primary btn-xl" type="submit">Save settings</button>
</form>`;
}

// ---------- Review and open ----------

/** The only place an event opens: the administrator sees what the public will see, then confirms. */
export async function openEventPage(a: AdminCtx, e: EventRec): Promise<Response> {
  const path = `/admin/e/${e.id}/open`;
  const c = e.config;
  const problems = [...setupProblems(e), ...validateConfig(c)];
  if (e.status === 'active') return adminPage(a, e, 'Open event', html`<h1>${e.name}</h1><p>This event is already open. To close it, choose draft in <a href="/admin/e/${e.id}/settings">Settings</a>.</p>${eventSummary(a, e)}`, flashFrom(a));

  if (a.req.method === 'POST') {
    const f = await formFields(a.req);
    if (problems.length) return redirect(back(path, undefined, 'The event cannot open yet. See what is missing below.'));
    if (f('confirm') !== 'on') return redirect(back(path, undefined, 'Please tick the box to confirm that you checked the details.'));
    // A new version also stops a settings tab opened before this moment from putting the event back to draft.
    const version = randomToken(9);
    const opened = { sql: "EXISTS (SELECT 1 FROM events WHERE id = ? AND json_extract(config, '$.settings_version') = ?)", values: [e.id, version] };
    const [update] = await a.env.DB.batch([
      a.env.DB.prepare(
        `UPDATE events SET status = 'active', config = json_set(config, '$.settings_version', ?), updated_at = ?
         WHERE id = ? AND status != 'active' AND COALESCE(json_extract(config, '$.settings_version'), '') = ? RETURNING id`,
      ).bind(version, iso(a.now), e.id, f('settings_version')),
      auditStmt(a.env.DB, { eventId: e.id, actor: a.admin.email, action: 'event.open', entity: 'event', entityId: e.id, detail: { previous: e.status, event: eventFields(e), config: c, prizes: e.prizes } }, a.now, opened),
    ]);
    if (!update.results.length) return redirect(back(path, undefined, 'Not opened: the settings changed after you opened this page. Please check the details again.'));
    return redirect(back(path, 'The event is open.'));
  }

  const phase = phaseAt('active', c, a.now);
  return adminPage(
    a,
    e,
    'Open event',
    html`<h1>${e.name}: check before opening</h1>
${problems.length
    ? html`<div class="notice error"><strong>This event cannot open yet.</strong><ul>${problems.map((p) => html`<li>${p}</li>`)}</ul><a href="/admin/e/${e.id}/settings">Open Settings</a></div>`
    : html`<p>This is what the public will see. If anything is wrong, change it in <a href="/admin/e/${e.id}/settings">Settings</a> first.</p>`}
${!problems.length && (phase === 'closed' || phase === 'review' || phase === 'voting') ? html`<div class="notice warn"><strong>Check the dates.</strong> The registration closing time has already passed, so nobody could register.</div>` : ''}
${eventSummary(a, e)}
${problems.length
    ? ''
    : html`<form method="post" class="form-section stack"><input type="hidden" name="settings_version" value="${c.settings_version}">
<p>After opening: ${phase === 'registration' ? html`<strong>registration opens immediately</strong>` : phase === 'upcoming' ? html`registration opens ${formatLocal(c.registration_opens || '', e.zone, c.timezone_label)}` : 'the public pages become visible'}. Voting opens ${formatLocal(c.voting_opens, e.zone, c.timezone_label)}.</p>
<label class="check-row"><input type="checkbox" name="confirm" required><span>I checked the dates, prizes, eligibility and rules above, and I am authorised to open this event to the public.</span></label>
<button class="btn btn-primary btn-xl" type="submit" data-confirm="Open ${e.name} to the public?">Open event to the public</button></form>`}`,
    flashFrom(a),
  );
}

function eventSummary(a: AdminCtx, e: EventRec): Raw {
  const c = e.config;
  const missing = html`<em>not set</em>`;
  const when = (s: string | null) => (s ? `${formatLocal(s, e.zone, c.timezone_label)} (${offsetLabel(Date.parse(s), e.zone)})` : missing);
  const num = (n: number) => (n ? String(n) : missing);
  return html`<section class="panel"><h2>Event details</h2><dl class="kv">
<dt>Event</dt><dd>${e.name} (${e.short_name})</dd>
<dt>Place</dt><dd>${[e.venue, e.city, e.country].filter(Boolean).join(', ') || missing}</dd>
<dt>Time zone</dt><dd>${e.timezone || missing}</dd>
<dt>Registration opens</dt><dd>${c.registration_opens ? when(c.registration_opens) : 'as soon as the event is opened'}</dd>
<dt>Registration closes</dt><dd>${when(c.registration_closes)}</dd>
<dt>Corrections close</dt><dd>${when(c.correction_closes)}</dd>
<dt>Voting opens</dt><dd>${when(c.voting_opens)}</dd>
<dt>Voting closes</dt><dd>${when(c.voting_closes)}</dd>
<dt>Live event</dt><dd>${when(e.starts_at)}</dd>
<dt>Prizes</dt><dd>${e.prizes.length ? html`${e.prizes.map((p) => html`${p.label}: <b>${money(p.amount, p.currency)}</b><br>`)}Total: ${totalMoney(e)}` : missing}</dd>
<dt>Ages</dt><dd>${num(c.min_age)} to ${num(c.max_age)} on ${c.age_reference_date ? formatLocalDate(`${c.age_reference_date}T00:00:00.000Z`, 0) : missing}${c.eligibility_note ? html`<br>${c.eligibility_note}` : ''}</dd>
<dt>Groups and videos</dt><dd>Up to ${num(c.group_max_members)} performers; videos up to ${num(c.video_max_minutes)} minutes</dd>
<dt>Finalists</dt><dd>${finalistCount(c) ? `${finalistCount(c)} (${c.public_finalists} by public vote, ${c.judge_finalists} by judges)` : missing}</dd>
<dt>Voting by</dt><dd>${[c.email_voting_enabled && 'email code', c.facebook_voting_enabled && 'Facebook Login'].filter(Boolean).join(' and ') || missing}</dd>
<dt>First registration number</dt><dd>${e.id_prefix}-${String(e.reg_seq + 1).padStart(4, '0')}</dd>
<dt>Promotional text</dt><dd>${[c.promo_intro, c.promo_headline, c.promo_tagline].filter(Boolean).join(' / ')}</dd>
<dt>Recruitment link</dt><dd>${recruitmentUrl(a.env, e)}</dd>
<dt>Home page</dt><dd>${c.listed || e.id === a.env.DEFAULT_EVENT_ID ? 'Shown on the platform home page' : 'Not shown on the platform home page'}</dd>
</dl></section>
<section class="panel prose"><h2>Competition rules</h2>${c.rules.trim() ? simpleText(c.rules) : missing}</section>`;
}
