// Shared public UI fragments.
import type { Env } from '../types.ts';
import { finalistCount, numberWord, type EventConfig } from './config.ts';
import { totalPrizes, type EventRec } from './db.ts';
import { html, money, raw, type Raw } from './html.ts';
import { facebookEmbed, youtubeEmbed } from './links.ts';
import { eventCurrency, recruitmentUrl } from './setup.ts';
import { formatLocal, formatShort, phaseAt, type Phase } from './time.ts';

/** "₱35,000", "US$5,000" or "KES 50,000", in the event's own currency. */
export const totalMoney = (e: EventRec): string => money(totalPrizes(e), eventCurrency(e));
export const grandMoney = (e: EventRec): string => (e.prizes[0] ? money(e.prizes[0].amount, eventCurrency(e)) : '');

/** Event details for the graphics made in the browser (public/static/js/promo.js). Everything comes from this event. */
export function promoBase(env: Env, e: EventRec, votingPrefix: string) {
  const c = e.config;
  const n = finalistCount(c);
  return {
    eventName: e.name,
    shortName: e.short_name,
    city: e.city,
    venue: e.venue,
    dateLine: formatLocal(e.starts_at, e.zone, c.timezone_label),
    grandPrize: grandMoney(e),
    grandLabel: e.prizes[0]?.label ?? '',
    totalPrizes: totalMoney(e),
    prizes: e.prizes.map((p) => ({ label: p.label, amount: money(p.amount, p.currency) })),
    votingLine: `${votingPrefix} ${formatShort(c.voting_opens, e.zone)} – ${formatShort(c.voting_closes, e.zone)} ${c.timezone_label}`,
    registerLine: `Register by ${formatShort(c.registration_closes, e.zone)} ${c.timezone_label}`,
    recruitmentUrl: recruitmentUrl(env, e),
    eligibilityLine: `Ages ${c.min_age}–${c.max_age} • Solo artists and groups of up to ${c.group_max_members}`,
    finalistsLine: `${n} finalist${n === 1 ? ' performs' : 's perform'} live`,
    intro: c.promo_intro,
    headline: c.promo_headline,
    tagline: c.promo_tagline,
  };
}

export function prizeBlock(e: EventRec): Raw {
  const [first, ...rest] = e.prizes;
  if (!first) return raw('');
  return html`<section class="prize-block" aria-label="Cash prizes">
  <div class="prize prize-grand"><span class="prize-rank">${first.label}</span><span class="prize-amount">${money(first.amount, first.currency)}</span></div>
  <div class="prize-row">${rest.map((p) => html`<div class="prize"><span class="prize-rank">${p.label}</span><span class="prize-amount">${money(p.amount, p.currency)}</span></div>`)}</div>
  <p class="prize-total">${totalMoney(e)} in total cash prizes</p>
</section>`;
}

export function followButtons(c: EventConfig, opts: { compact?: boolean } = {}): Raw {
  if (!c.facebook_page_url && !c.messenger_url) return raw('');
  return html`<div class="follow-buttons${opts.compact ? ' compact' : ''}">
  ${c.facebook_page_url ? html`<a class="btn btn-facebook" href="${c.facebook_page_url}" target="_blank" rel="noopener">Follow Light The Mic on Facebook</a>` : ''}
  ${c.messenger_url ? html`<a class="btn btn-outline" href="${c.messenger_url}" target="_blank" rel="noopener">Message us on Messenger</a>` : ''}
</div>`;
}

export function shareButtons(url: string, shareText: string, label = 'Share'): Raw {
  const fb = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`;
  const messenger = `fb-messenger://share/?link=${encodeURIComponent(url)}`;
  return html`<div class="share-buttons" data-share-root data-url="${url}" data-text="${shareText}">
  <a class="btn btn-facebook" href="${fb}" target="_blank" rel="noopener" data-share-facebook>${label} on Facebook</a>
  <a class="btn btn-outline mobile-only" href="${messenger}" data-share-messenger>Send in Messenger</a>
  <button class="btn btn-outline" type="button" data-share-native hidden>More sharing options…</button>
  <button class="btn btn-outline" type="button" data-copy-text="${url}">Copy link</button>
</div>`;
}

export function videoEmbed(p: { video_platform: string; video_id: string | null; video_url: string; video_status: string; stage_name: string }): Raw {
  const link = html`<p class="video-fallback"><a href="${p.video_url}" target="_blank" rel="noopener">Watch on ${p.video_platform === 'youtube' ? 'YouTube' : 'Facebook'} ↗</a></p>`;
  if (p.video_status === 'broken') {
    return html`<div class="video-unavailable"><strong>Video being updated</strong><p>This performance video is temporarily unavailable. Please check back soon.</p></div>`;
  }
  const src = p.video_platform === 'youtube' && p.video_id ? youtubeEmbed(p.video_id) : p.video_platform === 'facebook' ? facebookEmbed(p.video_url) : null;
  if (!src) return link;
  return html`<div class="video-frame"><iframe src="${src}" title="${p.stage_name} performance video" loading="lazy"
  allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>${link}`;
}

export function phaseNotice(e: EventRec, now: number): Raw {
  const c = e.config;
  const off = e.zone;
  const tz = c.timezone_label;
  const n = finalistCount(c);
  const p: Phase = phaseAt(e.status, c, now);
  const map: Record<Phase, Raw> = {
    draft: html`<p>This competition is not open yet.</p>`,
    upcoming: html`<p>Registration opens <strong>${c.registration_opens ? formatLocal(c.registration_opens, off, tz) : ''}</strong>.</p>`,
    registration: html`<p>Registration and video links close <strong>${formatLocal(c.registration_closes, off, tz)}</strong>. Public voting opens <strong>${formatShort(c.voting_opens, off)} ${tz}</strong>.</p>`,
    review: html`<p>Registration is closed. Public voting opens <strong>${formatLocal(c.voting_opens, off, tz)}</strong>.</p>`,
    voting: html`<p><strong>Public voting is open</strong> until ${formatLocal(c.voting_closes, off, tz)}. One verified vote per person per day.</p>`,
    closed: html`<p>Public voting has closed. ${e.finalists_published_at ? n === 1 ? 'The finalist has been announced!' : `The ${numberWord(n)} finalists have been announced!` : 'Finalists will be announced soon.'}</p>`,
    archived: html`<p>This competition has ended.</p>`,
  };
  return html`<div class="phase-notice phase-${p}">${map[p]}</div>`;
}

export function eventFacts(e: EventRec): Raw {
  return html`<dl class="facts">
  <div><dt>Live event</dt><dd>${formatLocal(e.starts_at, e.zone, e.config.timezone_label)}</dd></div>
  <div><dt>Venue</dt><dd>${[e.venue, e.city, e.country].filter(Boolean).join(', ')}</dd></div>
</dl>`;
}

export const STATUS_LABELS: Record<string, string> = {
  submitted: 'Submitted, awaiting review',
  needs_correction: 'Correction needed',
  resubmitted: 'Updated, awaiting review',
  approved: 'Approved',
  rejected: 'Not approved',
  withdrawn: 'Withdrawn',
};

export const CONTACT_LABELS: Record<string, string> = {
  not_contacted: 'Not contacted yet',
  awaiting_reply: 'Messaged, awaiting reply',
  connected: 'Communication established',
  unreachable: 'Unreachable',
};
