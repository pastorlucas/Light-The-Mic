// Public pages: event gallery, registration form, artist voting pages, finalists, privacy, media.
import type { App } from '../types.ts';
import { adminEmail, loadAdmin, can } from '../lib/auth.ts';
import { finalistCount, numberWord } from '../lib/config.ts';
import { getEvent, getPublicArtist, listEvents, listPublicArtists, publicArtistUrl, statusTokenHash, type EventRec, type PublicArtist } from '../lib/db.ts';
import { html, jsonScript, page, raw, simpleText } from '../lib/html.ts';
import { htmlResponse, redirect, text } from '../lib/http.ts';
import { youtubeThumb } from '../lib/links.ts';
import { mobileExample } from '../lib/registration.ts';
import { setupProblems } from '../lib/setup.ts';
import { canRegister, formatLocal, formatLocalDate, localDay, phaseAt } from '../lib/time.ts';
import { eventFacts, followButtons, grandMoney, phaseNotice, prizeBlock, promoBase, shareButtons, totalMoney, videoEmbed } from '../lib/ui.ts';

export function notFoundPage(message = 'Page not found.'): Response {
  return htmlResponse(page({ title: 'Not found | Light The Mic', noindex: true }, html`<main class="wrap section"><h1>Not found</h1><p>${message}</p></main>`), 404);
}

function photoUrl(env: App['env'], a: { artist_id: string }) {
  return `${env.PUBLIC_BASE_URL}/media/photo/${a.artist_id}`;
}

function promoData(app: App, e: EventRec, a: PublicArtist | null) {
  return {
    ...promoBase(app.env, e, 'Vote daily'),
    artist: a
      ? {
          stageName: a.stage_name,
          category: a.category,
          photoUrl: `/media/photo/${a.artist_id}`,
          voteUrl: publicArtistUrl(app.env, e.id, a.slug),
          slug: a.slug,
        }
      : null,
  };
}

// ---------- Home ----------

/**
 * Open events that chose to be listed, plus the default event. An open event that is not listed (a private test,
 * for example) is never shown here. With exactly one event, visitors go straight to it.
 */
export async function homePage(app: App): Promise<Response> {
  const open: EventRec[] = [];
  for (const row of await listEvents(app.env.DB)) {
    if (row.status !== 'active') continue;
    const e = await getEvent(app.env.DB, row.id);
    if (e && (e.config.listed || e.id === app.env.DEFAULT_EVENT_ID)) open.push(e);
  }
  if (open.length === 1) return redirect(`/${open[0].id}`, 302);
  open.reverse(); // soonest event first
  return htmlResponse(
    page(
      { title: 'Light The Mic | Artist competitions', description: 'Light The Mic Christian artist competitions.', scripts: ['/static/js/common.js'] },
      html`<main class="wrap section"><h1>Light The Mic competitions</h1>
${open.length
    ? html`<ul class="list">${open.map((e) => html`<li><a href="/${e.id}"><strong>${e.name}</strong></a><br><span class="muted">${e.city}, ${e.country} · ${formatLocal(e.starts_at, e.zone, e.config.timezone_label)}</span></li>`)}</ul>`
    : html`<p>No competition is open right now. Please check back soon, or visit <a href="${app.env.SITE_URL}">our website</a>.</p>`}
</main>`,
    ),
  );
}

// ---------- Rules ----------

export async function rulesPage(app: App, eventId: string): Promise<Response> {
  const e = await getEvent(app.env.DB, eventId);
  if (!e || e.status === 'draft' || !e.config.rules.trim()) return notFoundPage('The rules for this event are not available.');
  const url = `${app.env.PUBLIC_BASE_URL}/${e.id}/rules`;
  return htmlResponse(
    page(
      { title: `Competition rules | ${e.name}`, description: `The rules of the ${e.name} artist competition.`, canonical: url, tag: e.short_name, homeHref: `/${e.id}` },
      html`<main class="wrap section narrow prose"><p class="eyebrow">${e.name}</p><h1>Competition rules</h1>
${e.config.eligibility_note ? html`<p><strong>${e.config.eligibility_note}</strong></p>` : ''}
${simpleText(e.config.rules)}
<p><a href="/${e.id}/register">Artist registration →</a></p></main>`,
    ),
  );
}

// ---------- Gallery ----------

function dailyShuffle<T>(items: T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    const j = h % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export async function galleryPage(app: App, eventId: string): Promise<Response> {
  const e = await getEvent(app.env.DB, eventId);
  if (!e || e.status === 'draft') return notFoundPage('This event does not exist.');
  const phase = phaseAt(e.status, e.config, app.now);
  const day = localDay(app.now, e.zone);
  const artists = dailyShuffle(await listPublicArtists(app.env.DB, e.id), `${e.id}:${day}`);
  const finalists = e.finalists_published_at ? await publishedFinalists(app, e) : [];
  const url = `${app.env.PUBLIC_BASE_URL}/${e.id}`;
  const body = html`<main>
<section class="hero-band"><div class="wrap">
  <p class="eyebrow">${e.name}</p>
  <h1>${phase === 'voting' ? 'Vote for your favourite artist' : 'Meet the artists'}</h1>
  ${phaseNotice(e, app.now)}
  ${eventFacts(e)}
  ${canRegister(e.status, e.config, app.now) ? html`<a class="btn btn-primary" href="/${e.id}/register">Register as an artist</a>` : ''}
</div></section>
${finalists.length ? html`<section class="wrap section"><h2>The finalists</h2><div class="artist-grid">${finalists.map((a) => artistCard(app, e, a, true))}</div></section>` : ''}
<section class="wrap section">
  ${artists.length ? html`<h2>${finalists.length ? 'All artists' : 'Artists'}</h2><p class="muted">Shown in a different random order each day.</p><div class="artist-grid">${artists.map((a) => artistCard(app, e, a, false))}</div>`
    : html`<p class="muted">Approved artists will appear here soon.</p>`}
</section>
<section class="wrap section">${prizeBlock(e)}${followButtons(e.config)}${shareButtons(url, `${e.name}: vote for Christian artists!`)}
${e.config.rules.trim() ? html`<p><a href="/${e.id}/rules">Competition rules →</a></p>` : ''}</section>
</main>`;
  return htmlResponse(
    page(
      {
        title: `${e.name} | Artists`,
        description: `Watch and vote for the artists of ${e.name}.`,
        canonical: url,
        tag: e.short_name,
        homeHref: `/${e.id}`,
        og: { title: `${e.name}: Vote for your favourite Christian artist`, description: `Win ${grandMoney(e)}! Watch the performances and vote daily.`, url },
        fbAppId: app.env.FACEBOOK_APP_ID,
        scripts: ['/static/js/common.js'],
      },
      body,
    ),
  );
}

function artistCard(app: App, e: EventRec, a: PublicArtist, finalist: boolean) {
  return html`<a class="artist-card${finalist ? ' is-finalist' : ''}" href="/${e.id}/${a.slug}">
  <span class="artist-photo">${a.photo_key ? html`<img src="/media/photo/${a.artist_id}" alt="" loading="lazy" decoding="async">` : a.video_id ? html`<img src="${youtubeThumb(a.video_id)}" alt="" loading="lazy">` : ''}</span>
  <span class="artist-meta"><strong>${a.stage_name}</strong><small>${a.category}${a.public_city ? ` · ${a.public_city}` : ''}</small>${finalist ? html`<em>Finalist</em>` : ''}</span>
</a>`;
}

async function publishedFinalists(app: App, e: EventRec): Promise<PublicArtist[]> {
  const r = await app.env.DB.prepare(
    `SELECT p.artist_id, p.slug, p.stage_name, p.category, CASE WHEN p.hide_city = 1 THEN NULL ELSE p.public_city END AS public_city,
      p.bio, p.photo_key, p.og_key, p.video_platform, p.video_url, p.video_id, p.video_status, a.is_group
     FROM finalists f JOIN artist_profiles p ON p.artist_id = f.artist_id JOIN artists a ON a.id = f.artist_id
     WHERE f.event_id = ? AND f.confirmed_at IS NOT NULL ORDER BY f.position`,
  )
    .bind(e.id)
    .all<PublicArtist>();
  return r.results;
}

// ---------- Finalists page ----------

export async function finalistsPage(app: App, eventId: string): Promise<Response> {
  const e = await getEvent(app.env.DB, eventId);
  if (!e) return notFoundPage();
  if (!e.finalists_published_at) return redirect(`/${e.id}`, 302);
  const list = await publishedFinalists(app, e);
  const url = `${app.env.PUBLIC_BASE_URL}/${e.id}/finalists`;
  const n = finalistCount(e.config);
  return htmlResponse(
    page(
      {
        title: `${e.name} | The Finalists`,
        canonical: url,
        tag: e.short_name,
        homeHref: `/${e.id}`,
        og: { title: `${e.name}: Meet the ${n === 1 ? 'finalist' : `${numberWord(n)} finalists`}!`, description: `See them live ${formatLocal(e.starts_at, e.zone, e.config.timezone_label)} at ${e.venue}.`, url },
        scripts: ['/static/js/common.js'],
      },
      html`<main><section class="hero-band"><div class="wrap"><p class="eyebrow">${e.name}</p><h1>The finalists</h1>${eventFacts(e)}</div></section>
<section class="wrap section"><div class="artist-grid">${list.map((a) => artistCard(app, e, a, true))}</div>${prizeBlock(e)}${shareButtons(url, `${e.name} finalists`)}</section></main>`,
    ),
  );
}

// ---------- Artist voting page ----------

export async function artistPage(app: App, eventId: string, slug: string): Promise<Response> {
  const e = await getEvent(app.env.DB, eventId);
  if (!e || e.status === 'draft') return notFoundPage();
  const a = await getPublicArtist(app.env.DB, e.id, slug);
  if (!a) return notFoundPage('This artist page is not available.');
  const env = app.env;
  const c = e.config;
  const off = e.zone;
  const url = publicArtistUrl(env, e.id, a.slug);
  const phase = phaseAt(e.status, c, app.now);
  const grand = grandMoney(e);
  const isFinalist = e.finalists_published_at
    ? !!(await env.DB.prepare('SELECT 1 FROM finalists WHERE event_id = ? AND artist_id = ? AND confirmed_at IS NOT NULL').bind(e.id, a.artist_id).first())
    : false;
  const ogImage = `${env.PUBLIC_BASE_URL}/og/${e.id}/${a.slug}.jpg`;
  const count = c.show_public_counts
    ? await env.DB.prepare("SELECT COUNT(*) AS n FROM votes WHERE event_id = ? AND artist_id = ? AND status = 'counted'").bind(e.id, a.artist_id).first<{ n: number }>()
    : null;

  const voteBox =
    phase === 'voting'
      ? html`<div class="vote-box" id="vote-box" data-event="${e.id}" data-slug="${a.slug}" data-stage-name="${a.stage_name}"
  data-email="${c.email_voting_enabled ? '1' : ''}" data-facebook="${c.facebook_voting_enabled && env.FACEBOOK_APP_ID ? '1' : ''}"
  data-turnstile="${env.TURNSTILE_SITE_KEY || ''}">
  <button class="btn btn-primary btn-xl" type="button" data-vote-button>Vote for ${a.stage_name}</button>
  <p class="muted small">One verified vote per person per day (resets at midnight ${c.timezone_label}). Voting closes ${formatLocal(c.voting_closes, off, c.timezone_label)}.</p>
  <div class="vote-panel" data-vote-panel hidden></div>
  <p class="vote-status" data-vote-status role="status" aria-live="polite"></p>
</div>`
      : phase === 'registration' || phase === 'review'
        ? html`<div class="vote-box"><p class="vote-soon">Voting opens <strong>${formatLocal(c.voting_opens, off, c.timezone_label)}</strong></p><p class="muted small">Share this page now so your supporters are ready to vote every day.</p></div>`
        : html`<div class="vote-box"><p class="vote-soon">${isFinalist ? 'FINALIST 🏆' : 'Public voting has closed.'}</p></div>`;

  const body = html`<main>
<section class="artist-hero"><div class="wrap artist-hero-inner">
  <div class="artist-hero-photo"><img src="/media/photo/${a.artist_id}" alt="${a.stage_name}" decoding="async"></div>
  <div>
    <p class="eyebrow">${e.name}${isFinalist ? ' · Finalist' : ''}</p>
    <h1>${a.stage_name}</h1>
    <p class="artist-sub">${a.category}${a.public_city ? ` · ${a.public_city}` : ''}</p>
    ${count ? html`<p class="vote-count"><strong>${count.n}</strong> verified votes</p>` : ''}
    ${voteBox}
  </div>
</div></section>
<section class="wrap section narrow">
  ${videoEmbed(a)}
  <h2>About ${a.stage_name}</h2>
  <p class="bio">${a.bio}</p>
</section>
<section class="wrap section narrow">
  <h2>Share and invite supporters</h2>
  ${shareButtons(url, `Please vote for ${a.stage_name} at ${e.name}! One vote per day.`)}
  ${followButtons(c)}
</section>
<section class="wrap section narrow promo-tools" id="promo">
  <h2>Promotional downloads</h2>
  <p class="muted">Personal QR code and posters for ${a.stage_name}. Every QR code is checked automatically before download.</p>
  <div class="promo-buttons">
    <button class="btn btn-outline" type="button" data-promo="qr">Download QR code</button>
    <button class="btn btn-outline" type="button" data-promo="poster">Download Facebook poster</button>
    <button class="btn btn-outline" type="button" data-promo="story">Download Story graphic</button>
  </div>
  <p class="promo-status" data-promo-status role="status" aria-live="polite"></p>
  ${jsonScript('promo-data', promoData(app, e, a))}
</section>
<section class="wrap section narrow">
  ${grand ? html`<p class="prize-callout">Grand prize <strong>${grand}</strong> · ${totalMoney(e)} in total cash prizes</p>` : ''}
  <p><a href="/${e.id}">See all artists →</a></p>
</section>
</main>`;

  return htmlResponse(
    page(
      {
        title: `Vote for ${a.stage_name} | ${e.name}`,
        description: `${a.stage_name} is competing in ${e.name}. Watch the performance and vote once a day.`,
        canonical: url,
        tag: e.short_name,
        homeHref: `/${e.id}`,
        og: {
          title: `Vote for ${a.stage_name} | ${e.name}`,
          description: `Watch ${a.stage_name}'s performance and vote once a day.${grand ? ` Grand prize ${grand}!` : ''}`,
          url,
          image: ogImage,
          imageWidth: 1200,
          imageHeight: 630,
          type: 'profile',
        },
        fbAppId: env.FACEBOOK_APP_ID,
        head: env.TURNSTILE_SITE_KEY && phase === 'voting' ? raw('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script>') : undefined,
        scripts: ['/static/js/common.js', '/static/vendor/qrcode.js', '/static/vendor/jsQR.js', '/static/js/promo.js', '/static/js/vote.js'],
      },
      body,
    ),
    200,
    { 'Cache-Control': 'public, max-age=60' },
  );
}

// ---------- Registration form ----------

export async function registerPage(app: App, eventId: string): Promise<Response> {
  const e = await getEvent(app.env.DB, eventId);
  if (!e || e.status === 'draft') return notFoundPage();
  const c = e.config;
  const off = e.zone;
  const ready = setupProblems(e).length === 0;
  const open = ready && canRegister(e.status, c, app.now);
  const env = app.env;
  const refDate = formatLocalDate(`${c.age_reference_date}T00:00:00.000Z`, 0);
  const url = `${env.PUBLIC_BASE_URL}/${e.id}/register`;
  const options = c.categories.map((x) => html`<option>${x}</option>`);

  const form = html`<form id="register-form" class="reg-form" action="/api/events/${e.id}/register" method="post" enctype="multipart/form-data" novalidate data-ajax-form>
  <fieldset class="form-section">
    <legend>1 · Your performance</legend>
    <div class="field"><label for="stageName">Artist or group name</label><input id="stageName" name="stageName" maxlength="60" required autocomplete="off"><small data-error-for="stageName"></small></div>
    <div class="field"><span class="field-label">Are you performing solo or as a group?</span>
      <div class="choice-row">
        <label class="choice"><input type="radio" name="isGroup" value="0" checked> Solo artist</label>
        <label class="choice"><input type="radio" name="isGroup" value="1"> Group (2–${c.group_max_members} performers)</label>
      </div></div>
    <div class="field"><label for="category">Performance category</label><select id="category" name="category" required><option value="">Choose…</option>${options}</select><small data-error-for="category"></small></div>
    <div class="field"><label for="videoUrl">Performance video link (YouTube or Facebook)</label>
      <input id="videoUrl" name="videoUrl" type="url" inputmode="url" placeholder="https://youtu.be/… or https://www.facebook.com/…" required autocomplete="off">
      <small class="hint">Maximum ${c.video_max_minutes} minutes. YouTube: Public or Unlisted. Facebook: the post must be <strong>Public</strong>. Open the video, tap <em>Share</em>, then <em>Copy link</em>.</small>
      <small data-error-for="videoUrl"></small></div>
    <div class="field"><label for="bio">Short biography or testimony</label><textarea id="bio" name="bio" maxlength="1200" required placeholder="Tell voters who you are and what your music means to you."></textarea><small class="hint">This will appear on your public voting page.</small><small data-error-for="bio"></small></div>
    <div class="field"><label for="photo">Your photo (required)</label><input id="photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" required>
      <small class="hint">A clear, appropriate photo of you or your group. Used on your voting page and posters.</small><small data-error-for="photo"></small>
      <img class="photo-preview" data-photo-preview alt="" hidden></div>
  </fieldset>

  <fieldset class="form-section" data-group-section hidden>
    <legend>Group members</legend>
    <p class="hint">List every other performer (you are performer 1). All performers must be ${c.min_age}–${c.max_age} years old on ${refDate}.</p>
    <div data-members></div>
    <button class="btn btn-outline" type="button" data-add-member>+ Add performer</button>
    <small data-error-for="members"></small>
    <input type="hidden" name="members" value="[]">
  </fieldset>

  <fieldset class="form-section">
    <legend>2 · About you</legend>
    <p class="hint">For groups, the group leader or main contact fills this in. Private: never shown publicly.</p>
    ${c.eligibility_note ? html`<p class="notice">${c.eligibility_note}</p>` : ''}
    <div class="form-grid two">
      <div class="field"><label for="contactName">Full name</label><input id="contactName" name="contactName" autocomplete="name" required><small data-error-for="contactName"></small></div>
      <div class="field"><label for="dob">Date of birth</label><input id="dob" name="dob" type="date" required><small class="hint">Eligible ages: ${c.min_age}–${c.max_age} on ${refDate}.</small><small data-error-for="dob"></small></div>
      <div class="field"><label for="city">City / municipality</label><input id="city" name="city" autocomplete="address-level2" required><small data-error-for="city"></small></div>
      <div class="field"><label for="country">Country</label><input id="country" name="country" value="${e.country}" autocomplete="country-name" required><small data-error-for="country"></small></div>
      <div class="field"><label for="church">Church <span class="optional">(optional)</span></label><input id="church" name="church" maxlength="120"></div>
    </div>
  </fieldset>

  <fieldset class="form-section">
    <legend>3 · How we contact you</legend>
    <p class="hint">We mainly communicate through <strong>Facebook Messenger</strong>. Email is optional.</p>
    <div class="form-grid two">
      <div class="field"><label for="facebookContact">Facebook / Messenger name or profile link</label><input id="facebookContact" name="facebookContact" required placeholder="Your Facebook name or facebook.com/…"><small data-error-for="facebookContact"></small></div>
      <div class="field"><label for="mobile">Mobile number</label><input id="mobile" name="mobile" type="tel" inputmode="tel" autocomplete="tel"><small class="hint">Example: ${mobileExample(e.country)}. Mobile or email is required.</small><small data-error-for="mobile"></small></div>
      <div class="field"><label for="email">Email <span class="optional">(optional)</span></label><input id="email" name="email" type="email" autocomplete="email"><small class="hint">If given, we'll email you status updates.</small><small data-error-for="email"></small></div>
    </div>
  </fieldset>

  <fieldset class="form-section" data-guardian-section hidden>
    <legend>Parent / guardian</legend>
    <p class="hint">You are under 18, so your parent or guardian must give consent. We will contact them and include them in all communication.</p>
    <div class="form-grid two">
      <div class="field"><label for="guardianName">Parent/guardian full name</label><input id="guardianName" name="guardianName"><small data-error-for="guardianName"></small></div>
      <div class="field"><label for="guardianRelationship">Relationship to you</label><input id="guardianRelationship" name="guardianRelationship" placeholder="e.g. Mother"><small data-error-for="guardianRelationship"></small></div>
      <div class="field"><label for="guardianMobile">Parent/guardian mobile</label><input id="guardianMobile" name="guardianMobile" type="tel" inputmode="tel"><small data-error-for="guardianMobile"></small></div>
      <div class="field"><label for="guardianEmail">Parent/guardian email <span class="optional">(optional)</span></label><input id="guardianEmail" name="guardianEmail" type="email"><small data-error-for="guardianEmail"></small></div>
      <div class="field"><label for="guardianFacebook">Parent/guardian Facebook <span class="optional">(optional)</span></label><input id="guardianFacebook" name="guardianFacebook"></div>
    </div>
  </fieldset>

  <fieldset class="form-section">
    <legend>4 · Confirm</legend>
    <div class="confirmations">
      <label class="check-row" data-guardian-consent hidden><input type="checkbox" name="guardianConsent"><span>My parent/guardian (and the parent/guardian of every performer under 18) knows about this application and consents to participation and publication. I understand Light The Mic will contact them to confirm.</span></label>
      <small data-error-for="guardianConsent"></small>
      <label class="check-row"><input type="checkbox" name="rulesAccepted" required><span>I have read and accept the <a href="/${e.id}/rules" target="_blank" rel="noopener">competition rules</a>, and the information I gave is true.</span></label>
      <small data-error-for="rulesAccepted"></small>
      <label class="check-row"><input type="checkbox" name="copyrightConfirmed" required><span>I confirm that I (and my group) have the necessary copyright and publication permissions for this performance and video.</span></label>
      <small data-error-for="copyrightConfirmed"></small>
      <label class="check-row"><input type="checkbox" name="publishConsent" required><span>If approved, Light The Mic may publish my artist name, photo, biography and performance video on its voting website, Facebook page and promotional materials.</span></label>
      <small data-error-for="publishConsent"></small>
      <label class="check-row"><input type="checkbox" name="announcementsOptIn"><span><strong>Optional:</strong> send me future Light The Mic ministry announcements.</span></label>
    </div>
    <p class="hint">Following our Facebook page is encouraged but is <strong>not</strong> required to take part. Read our <a href="/privacy" target="_blank">privacy notice</a>.</p>
    <div class="honeypot" aria-hidden="true"><label for="website">Website</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div>
    ${env.TURNSTILE_SITE_KEY ? html`<div class="cf-turnstile" data-sitekey="${env.TURNSTILE_SITE_KEY}"></div>` : ''}
    <button class="btn btn-primary btn-xl" type="submit" data-submit>Submit my registration</button>
    <p class="form-status" data-form-status role="status" aria-live="polite" tabindex="-1"></p>
  </fieldset>
</form>`;

  const body = html`<main>
<section class="hero-band"><div class="wrap">
  <p class="eyebrow">${e.name} · Artist registration</p>
  <h1>${c.promo_tagline || 'Artist registration'}</h1>
  ${phaseNotice(e, app.now)}
  ${prizeBlock(e)}
</div></section>
<section class="wrap section narrow">
  ${open ? form : html`<div class="notice"><h2>Registration is not open</h2><p>${!ready && canRegister(e.status, c, app.now) ? 'We are still preparing this competition. Please check back soon.' : phaseAt(e.status, c, app.now) === 'upcoming' && c.registration_opens ? `Registration opens ${formatLocal(c.registration_opens, off, c.timezone_label)}.` : 'Registration for this competition has closed.'}</p><p><a href="/${e.id}">See the artists →</a></p></div>`}
</section>
${jsonScript('reg-config', { refDate: c.age_reference_date, minAge: c.min_age, maxAge: c.max_age, groupMax: c.group_max_members })}
</main>`;

  return htmlResponse(
    page(
      {
        title: `Artist registration | ${e.name}`,
        description: `Register for the ${e.name} Christian artist competition. Win ${grandMoney(e)}!`,
        canonical: url,
        tag: e.short_name,
        homeHref: c.recruitment_url || `/${e.id}`,
        og: { title: [c.promo_intro, c.promo_headline, e.name].filter(Boolean).join(' '), description: `Win ${grandMoney(e)}: ${totalMoney(e)} in total cash prizes.`, url },
        head: env.TURNSTILE_SITE_KEY ? raw('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>') : undefined,
        scripts: ['/static/js/common.js', '/static/js/register.js'],
      },
      body,
    ),
  );
}

// ---------- Privacy notice ----------

export function privacyPage(): Response {
  return htmlResponse(
    page(
      { title: 'Privacy notice | Light The Mic' },
      html`<main class="wrap section narrow prose">
<h1>Privacy notice</h1>
<p>Light The Mic ("we") runs Christian artist competitions. This notice explains how we handle personal information in every country where we hold an event, under the privacy laws that apply there, including the Philippine Data Privacy Act of 2012 (RA 10173).</p>
<h2>What we collect from artists</h2>
<p>Name, date of birth, city and country, contact details (Facebook/Messenger, mobile, optional email), optional church, biography, photo, performance video link, group member names and dates of birth, and parent/guardian details for anyone under 18.</p>
<h2>What is public</h2>
<p>Only for <strong>approved</strong> artists: artist/group name, category, city (may be hidden), biography, photo and performance video. Legal names, dates of birth, ages, contact details and guardian details are never published.</p>
<h2>What we collect from voters</h2>
<p>To keep voting fair we verify each voter with a one-time email code or Facebook Login. We store only a scrambled (hashed) identifier, the email domain, and limited technical data (hashed network address, network provider, a device identifier cookie) to detect automated or duplicate voting.</p>
<h2>How we use it</h2>
<p>To run the competition, communicate with participants (mainly through Facebook Messenger), verify parental consent, prevent fraud and announce results. Ministry announcements are sent only to people who opt in separately.</p>
<h2>Who can see it</h2>
<p>Only authorised Light The Mic ministry administrators for the specific event. We do not sell personal information.</p>
<p>We use Resend, an email delivery service, to send emails such as voting codes and application updates. Resend receives the recipient's email address and the content of the message, only so it can deliver the email for us, and may process them outside your country.</p>
<h2>Retention</h2>
<p>Competition records are kept for up to 12 months after the event, then deleted or anonymised, except where needed for prize or legal records.</p>
<h2>Your rights</h2>
<p>You may ask to access, correct or delete your information, or withdraw from the competition, by messaging the Light The Mic Facebook page. To have your data deleted, follow our <a href="/data-deletion">data deletion instructions</a>.</p>
<h2 id="facebook-data-deletion">Facebook Login: user data deletion instructions</h2>
<p>If you verify your vote with Facebook Login, we ask Facebook only for your basic public profile permission, and we read only your app-specific Facebook ID. We do <strong>not</strong> receive or store your name, email address, profile photo, friends or posts.</p>
<p>What we keep:</p>
<ul>
  <li>a scrambled (one-way hashed) code made from your app-specific Facebook ID, so each person can vote only once per day;</li>
  <li>the votes you cast (date, artist, and the limited technical data described above);</li>
  <li>a sign-in session cookie on your device, which expires after 30 days.</li>
</ul>
<p><strong>To delete this data:</strong></p>
<ol>
  <li>Open Facebook and go to <em>Settings &amp; privacy → Settings → Apps and websites</em> (on some devices: <em>Settings → Security and login → Apps and websites</em>).</li>
  <li>Find <em>Light The Mic</em> and choose <em>Remove</em>. We can then no longer receive any information from your Facebook account.</li>
  <li>Send a message to the official Light The Mic Facebook page saying “Please delete my Facebook Login voting data.” We will reply and complete your request within 30 days.</li>
</ol>
<p>On your own device, you can remove the sign-in session immediately by clearing this website's cookies in your browser settings.</p>
<p>Deleting your data does not change vote totals or results that were already counted or announced. In any case, all voter records are deleted or anonymised no later than 12 months after the event.</p>
</main>`,
    ),
  );
}

// ---------- Data deletion instructions (the address registered with Meta) ----------

/** Public in every event status. Deletion requests are handled by hand, so promise only what the team can do. */
export function dataDeletionPage(): Response {
  return htmlResponse(
    page(
      { title: 'Data deletion instructions | Light The Mic', description: 'How to ask Light The Mic to delete your personal information, including Facebook Login data.' },
      html`<main class="wrap section narrow prose">
<h1>Data deletion instructions</h1>
<p>You can ask Light The Mic to delete the personal information we hold about you, including any data connected to Facebook Login. It is free, and you do not need an account.</p>
<h2>How to ask</h2>
<ol>
  <li>Send a message to the official Light The Mic page: <a href="https://m.me/lightthemic">m.me/lightthemic</a> or <a href="https://www.facebook.com/lightthemic/">facebook.com/lightthemic</a>.</li>
  <li>Write “Please delete my data” and say whether you are an artist, a parent or guardian, or a voter.</li>
  <li>We will reply there, confirm that the request is yours, and complete it within 30 days. We will message you when it is done.</li>
</ol>
<p>Please do not post personal details publicly on the page. Never send us a password or a sign-in code.</p>
<h2 id="facebook">If you used Facebook Login to vote</h2>
<p>We receive only your app-specific Facebook ID and store it as a scrambled (one-way hashed) code. We do <strong>not</strong> receive or store your name, email address, profile photo, friends or posts.</p>
<ol>
  <li>In Facebook, go to <em>Settings &amp; privacy → Settings → Apps and websites</em>, find <em>Light The Mic</em> and choose <em>Remove</em>. This stops any further sharing with us, but does not delete what we already hold.</li>
  <li>Message us as described above and say “Please delete my Facebook Login voting data.”</li>
</ol>
<p>Because we do not keep your name, we may ask which artist you voted for, and when, to find your record.</p>
<h2>If you voted with your email address</h2>
<p>We store a scrambled code made from your email address, and the part after the @ sign. Tell us the address you voted with so we can find your record.</p>
<h2>If you are an artist, or a parent or guardian</h2>
<p>Include the registration number shown on your confirmation page. We will delete the application, including contact details, dates of birth, group member and guardian details, biography, photo and video link. Parents and guardians may ask on behalf of a child under 18.</p>
<p>Deleting your data also withdraws you from the competition. Withdrawing from your private status page removes you from the competition, but does not delete your data. To have it deleted, please message us.</p>
<h2>What we may keep</h2>
<ul>
  <li>Vote totals and results that were already counted or announced.</li>
  <li>Records we need for prizes or legal reasons, for only as long as they are needed.</li>
</ul>
<p>You can remove the voting sign-in from your own device at any time by clearing this website's cookies.</p>
<p>For everything we collect and why, read our <a href="/privacy">privacy notice</a>.</p>
</main>`,
    ),
  );
}

// ---------- Media (photos and preview cards) ----------

export async function photoMedia(app: App, artistId: string): Promise<Response> {
  if (!/^[a-f0-9]{24}$/.test(artistId)) return text('Not found', 404);
  const env = app.env;
  const row = await env.DB.prepare(
    `SELECT p.photo_key, p.published, a.status, a.event_id, a.status_token_hash FROM artist_profiles p JOIN artists a ON a.id = p.artist_id WHERE p.artist_id = ?`,
  )
    .bind(artistId)
    .first<{ photo_key: string | null; published: number; status: string; event_id: string; status_token_hash: string }>();
  if (!row || !row.photo_key) return text('Not found', 404);
  let allowed = row.published === 1 && row.status === 'approved';
  let isPublic = allowed;
  if (!allowed) {
    // The artist (via their private status token) or an authorised administrator may view unpublished photos.
    const t = app.url.searchParams.get('t');
    if (t && /^[A-Za-z0-9_-]{20,64}$/.test(t)) {
      allowed = (await statusTokenHash(t)) === row.status_token_hash;
    }
    if (!allowed) {
      const admin = await loadAdmin(env.DB, await adminEmail(app.req, env));
      allowed = can(admin, row.event_id, 'view');
    }
  }
  if (!allowed) return text('Not found', 404);
  const obj = await env.MEDIA.get(row.photo_key);
  if (!obj) return text('Not found', 404);
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg',
      'Cache-Control': isPublic ? 'public, max-age=3600' : 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function ogMedia(app: App, eventId: string, file: string): Promise<Response> {
  const slug = file.replace(/\.jpg$/, '');
  const a = await getPublicArtist(app.env.DB, eventId, slug);
  if (!a) return text('Not found', 404);
  const key = a.og_key || a.photo_key;
  if (!key) return text('Not found', 404);
  const obj = await app.env.MEDIA.get(key);
  if (!obj) return text('Not found', 404);
  return new Response(obj.body, {
    headers: { 'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' },
  });
}

export { photoUrl };
