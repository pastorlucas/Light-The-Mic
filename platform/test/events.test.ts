// Many events in different countries, currencies and time zones, against the real Worker code.
// CDO 2027 must stay exactly as it is, and no other event may show or inherit its details.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { absorbCookies, freshIp, loc, quiet, regForm, setup, stubNetwork, TIMES, type Harness } from './harness.ts';

stubNetwork();
const restore = quiet();
const SUPER = 'admin@example.org';

/** Anything on a public page of another event that matches this came from CDO 2027. */
const CDO_DETAILS = /CDO|Cagayan|Misamis|₱|PHP|PHT|Philippine|Manila|\bJan(uary)?\b|2027|25,000|35,000|0917/;

const NAIROBI: Record<string, string> = {
  name: 'Light The Mic Nairobi 2028', short_name: 'Nairobi 2028', city: 'Nairobi', country: 'Kenya', venue: 'Uhuru Hall', id_prefix: 'LTM-NBO',
  timezone: 'Africa/Nairobi', timezone_label: 'EAT', currency: 'kes',
  registration_opens: '', registration_closes: '2028-07-31T23:00', correction_closes: '2028-08-01T18:00', voting_opens: '2028-08-02T09:00', voting_closes: '2028-08-20T21:00',
  starts_at: '2028-08-26T17:00', age_reference_date: '2028-08-26', min_age: '13', max_age: '25', group_max_members: '6', video_max_minutes: '4',
  categories: 'Vocal Solo\nGospel Choir', eligibility_note: 'Open to residents of Nairobi County.', public_finalists: '4', judge_finalists: '4',
  prize_label_1: 'Winner', prize_amount_1: '100,000', prize_label_2: 'Runner-up', prize_amount_2: '40000',
  rules: '# Who may enter\n- Artists aged 13 to 25 who live in Nairobi County.\n# Voting\n- One vote per person per day.', email_voting_enabled: 'on', listed: 'on',
  promo_intro: 'Calling all', promo_headline: 'Kenyan psalmists!', promo_tagline: 'Sing to the Lord.', recruitment_url: '', consent_version: '2028-v1',
};

const NEW_YORK: Record<string, string> = {
  ...NAIROBI,
  name: 'Light The Mic New York 2028', short_name: 'New York 2028', city: 'New York', country: 'United States', venue: 'Hope Chapel', id_prefix: 'LTM-NYC',
  timezone: 'America/New_York', timezone_label: 'Eastern Time', currency: 'USD',
  registration_closes: '2028-10-28T12:00', correction_closes: '2028-10-29T12:00', voting_opens: '2028-10-30T18:00', voting_closes: '2028-11-10T18:00',
  starts_at: '2028-11-18T19:00', age_reference_date: '2028-11-18', min_age: '18', max_age: '40', public_finalists: '1', judge_finalists: '2',
  prize_label_1: 'First Prize', prize_amount_1: '5000', prize_label_2: 'Second Prize', prize_amount_2: '1500',
  eligibility_note: '', rules: 'Artists aged 18 to 40 may enter. One vote per person per day. The judges have the final decision.',
  promo_headline: 'New York worshippers!', promo_tagline: 'Every voice counts.',
};

const row = (h: Harness, id: string) => h.sqlite.prepare('SELECT * FROM events WHERE id = ?').get(id) as Record<string, string | number | null>;
const config = (h: Harness, id: string) => JSON.parse(String(row(h, id).config)) as Record<string, unknown>;
const prizes = (h: Harness, id: string) => h.sqlite.prepare('SELECT rank, label, amount, currency FROM prizes WHERE event_id = ? ORDER BY rank').all(id).map((p) => ({ ...p }));
const version = (h: Harness, id: string) => String(config(h, id).settings_version ?? '');
const snapshot = (h: Harness, id: string) => JSON.stringify([row(h, id), prizes(h, id)]);

function post(h: Harness, path: string, fields: Record<string, string>, now = TIMES.registration) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return h.request(path, { method: 'POST', body: fd, admin: SUPER, now });
}

const create = (h: Harness, id: string, e: Record<string, string>, copyFrom = 'cdo-2027') =>
  post(h, '/admin/api/e/_new/create', { id, name: e.name, short_name: e.short_name, city: e.city, country: e.country, venue: e.venue, id_prefix: e.id_prefix, copy_from: copyFrom });

const save = (h: Harness, id: string, fields: Record<string, string>) => post(h, `/admin/e/${id}/settings`, { settings_version: version(h, id), status: 'draft', ...fields });
const open = (h: Harness, id: string, fields: Record<string, string> = {}) => post(h, `/admin/e/${id}/open`, { settings_version: version(h, id), confirm: 'on', ...fields });

async function createOpen(h: Harness, id: string, e: Record<string, string>) {
  assert.equal((await create(h, id, e)).status, 303);
  const saved = await save(h, id, e);
  assert.equal(saved.status, 303, saved.status === 303 ? '' : await saved.text());
  const opened = await open(h, id);
  assert.ok(loc(opened).includes('The event is open'), loc(opened));
}

async function text(h: Harness, path: string, now: string) {
  const res = await h.request(path, { now });
  assert.equal(res.status, 200, path);
  return res.text();
}

async function register(h: Harness, id: string, now: string, o: Record<string, string>) {
  const res = await h.request(`/api/events/${id}/register`, { method: 'POST', body: regForm(o), now, ip: freshIp() });
  return { status: res.status, data: (await res.json()) as { regNumber?: string; error?: string; fields?: Record<string, string> } };
}

test('CDO 2027: the stored event keeps its dates, prizes, rules of entry and draft status', () => {
  const h = setup({}, { devSeed: false });
  const e = row(h, 'cdo-2027');
  assert.deepEqual(
    [e.status, e.starts_at, e.timezone, e.country, e.city, e.id_prefix, e.reg_seq],
    ['draft', '2027-01-29T10:00:00.000Z', 'Asia/Manila', 'Philippines', 'Cagayan de Oro', 'LTM-CDO', 0],
  );
  const c = config(h, 'cdo-2027');
  assert.deepEqual(
    [c.registration_closes, c.correction_closes, c.voting_opens, c.voting_closes, c.timezone_label, c.age_reference_date],
    ['2027-01-11T04:00:00.000Z', '2027-01-11T08:00:00.000Z', '2027-01-11T10:00:00.000Z', '2027-01-22T10:00:00.000Z', 'PHT', '2027-01-29'],
  );
  assert.deepEqual([c.min_age, c.max_age, c.group_max_members, c.video_max_minutes, c.public_finalists, c.judge_finalists, c.facebook_voting_enabled], [16, 35, 10, 5, 2, 3, false]);
  assert.deepEqual(prizes(h, 'cdo-2027'), [
    { rank: 1, label: 'Grand Prize', amount: 25000, currency: 'PHP' },
    { rank: 2, label: 'Second Place', amount: 8000, currency: 'PHP' },
    { rank: 3, label: 'Third Place', amount: 2000, currency: 'PHP' },
  ]);
});

test('new events: copying from CDO 2027 brings general settings only, never dates, prizes or rules', async () => {
  const h = setup();
  h.sqlite.exec(`UPDATE events SET config = json_set(config, '$.facebook_page_url', 'https://www.facebook.com/lightthemic/', '$.messenger_url', 'https://m.me/lightthemic') WHERE id = 'cdo-2027'`);
  const before = snapshot(h, 'cdo-2027');
  assert.equal((await create(h, 'nairobi-2028', NAIROBI)).status, 303);
  const e = row(h, 'nairobi-2028');
  assert.deepEqual([e.status, e.starts_at, e.timezone, e.country, e.id_prefix], ['draft', '', '', 'Kenya', 'LTM-NBO']);
  assert.deepEqual(prizes(h, 'nairobi-2028'), []);
  const c = config(h, 'nairobi-2028');
  assert.equal(c.messenger_url, 'https://m.me/lightthemic');
  assert.equal(c.registration_closes, '');
  assert.equal(c.rules, '');
  assert.equal(c.min_age, 0);
  assert.equal(c.recruitment_url, '');
  assert.doesNotMatch(JSON.stringify(c), CDO_DETAILS);
  const form = await text2(h, '/admin/e/nairobi-2028/settings');
  assert.ok(form.includes('Still needed before this event can open'));
  assert.ok(!form.includes('2027') && !form.includes('25000') && !form.includes('Grand Prize'));
  assert.equal(snapshot(h, 'cdo-2027'), before, 'CDO 2027 is untouched');
});

/** An admin page as text. */
async function text2(h: Harness, path: string) {
  const res = await h.request(path, { admin: SUPER, now: TIMES.registration });
  assert.equal(res.status, 200, path);
  return res.text();
}

test('opening: an incomplete event cannot open by any route, and takes no registrations', async () => {
  const h = setup();
  await create(h, 'nairobi-2028', NAIROBI);
  const review = await text2(h, '/admin/e/nairobi-2028/open');
  for (const missing of ['Time zone', 'Registration closing time', 'At least one prize', 'Competition rules', 'Currency', 'Number of finalists']) assert.ok(review.includes(missing), missing);
  assert.ok(!review.includes('Open event to the public'));
  assert.ok(loc(await open(h, 'nairobi-2028')).includes('cannot open yet'));
  assert.equal(row(h, 'nairobi-2028').status, 'draft');

  // A half-finished draft can be saved, and choosing "active" only leads to the review page.
  const partial = await save(h, 'nairobi-2028', { ...NAIROBI, rules: '', prize_label_1: '', prize_amount_1: '', prize_label_2: '', prize_amount_2: '', status: 'active' });
  assert.equal(partial.status, 303);
  assert.ok(loc(partial).startsWith('/admin/e/nairobi-2028/open'));
  assert.equal(row(h, 'nairobi-2028').status, 'draft');
  assert.ok(loc(await open(h, 'nairobi-2028')).includes('cannot open yet'));

  // Even if the database says "active", an incomplete event shows no form and stores no registration.
  h.sqlite.exec("UPDATE events SET status = 'active' WHERE id = 'nairobi-2028'");
  const page = await text(h, '/nairobi-2028/register', '2028-07-01T09:00:00.000Z');
  assert.ok(page.includes('still preparing') && !page.includes('Submit my registration'));
  assert.equal((await register(h, 'nairobi-2028', '2028-07-01T09:00:00.000Z', { country: 'Kenya' })).status, 409);
  assert.equal((h.sqlite.prepare('SELECT COUNT(*) AS n FROM artists').get() as { n: number }).n, 0);
});

test('opening: the administrator reviews the public details and confirms', async () => {
  const h = setup();
  await create(h, 'nairobi-2028', NAIROBI);
  await save(h, 'nairobi-2028', NAIROBI);
  const review = await text2(h, '/admin/e/nairobi-2028/open');
  for (const s of ['KES 100,000', 'KES 140,000', 'Monday, July 31, 2028, 11:00 PM EAT (UTC+3)', 'Saturday, August 26, 2028, 5:00 PM EAT', '13 to 25', 'LTM-NBO-0001', 'who live in Nairobi County', 'registration opens immediately']) {
    assert.ok(review.includes(s), s);
  }
  assert.ok(loc(await open(h, 'nairobi-2028', { confirm: '' })).includes('tick the box'));
  assert.ok(loc(await open(h, 'nairobi-2028', { settings_version: 'old' })).includes('settings changed'));
  assert.equal(row(h, 'nairobi-2028').status, 'draft');
  assert.equal((await h.request('/nairobi-2028/register', { now: TIMES.registration })).status, 404);

  // A settings tab opened before the event went live must not silently close it again.
  const oldTab = version(h, 'nairobi-2028');
  assert.ok(loc(await open(h, 'nairobi-2028')).includes('The event is open'));
  assert.equal(row(h, 'nairobi-2028').status, 'active');
  const late = await save(h, 'nairobi-2028', { ...NAIROBI, settings_version: oldTab });
  assert.equal(late.status, 200);
  assert.equal(row(h, 'nairobi-2028').status, 'active');
  assert.equal((h.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'event.open'").get() as { n: number }).n, 1);

  // An open event cannot lose a required detail.
  const broken = await save(h, 'nairobi-2028', { ...NAIROBI, status: 'active', rules: '' });
  assert.ok((await broken.text()).includes('cannot be empty'));
  assert.ok(String(config(h, 'nairobi-2028').rules).length > 40);
});

test('events in Kenya and the United States show only their own details, next to CDO 2027', async () => {
  const h = setup();
  const cdo = snapshot(h, 'cdo-2027');
  await createOpen(h, 'nairobi-2028', NAIROBI);
  await createOpen(h, 'newyork-2028', NEW_YORK);

  const when = { 'nairobi-2028': '2028-07-01T09:00:00.000Z', 'newyork-2028': '2028-10-01T15:00:00.000Z' } as const;
  for (const [id, now] of Object.entries(when)) {
    for (const path of [`/${id}`, `/${id}/register`, `/${id}/rules`, `/api/events/${id}/public`]) assert.doesNotMatch(await text(h, path, now), CDO_DETAILS, path);
  }

  const nairobi = await text(h, '/nairobi-2028/register', when['nairobi-2028']);
  for (const s of ['KES 100,000', 'KES 140,000 in total', 'Monday, July 31, 2028, 11:00 PM EAT', 'value="Kenya"', '13–25', 'August 26, 2028', 'Open to residents of Nairobi County.', 'Gospel Choir', 'Group (2–6', 'Maximum 4 minutes', 'Sing to the Lord.', 'Calling all Kenyan psalmists!', 'href="/nairobi-2028/rules"', 'with its country code']) {
    assert.ok(nairobi.includes(s), s);
  }
  const rules = await text(h, '/nairobi-2028/rules', when['nairobi-2028']);
  assert.ok(rules.includes('<h2>Who may enter</h2>') && rules.includes('<li>One vote per person per day.</li>'));

  const ny = await text(h, '/newyork-2028/register', when['newyork-2028']);
  for (const s of ['US$5,000', 'US$6,500 in total', 'Saturday, October 28, 2028, 12 noon Eastern Time', 'value="United States"', '18–40', 'Every voice counts.']) assert.ok(ny.includes(s), s);
  assert.doesNotMatch(ny, /KES|Nairobi|Kenya|EAT\b/);
  const promo = await text2(h, '/admin/e/newyork-2028/promo');
  assert.ok(promo.includes('http://localhost:8787/newyork-2028/register') && promo.includes('3 finalists perform live') && promo.includes('US$6,500'));
  assert.doesNotMatch(promo, CDO_DETAILS);

  // The schedule is stored in UTC from each event's own clock, including daylight saving time.
  assert.equal(config(h, 'nairobi-2028').registration_closes, '2028-07-31T20:00:00.000Z');
  assert.equal(config(h, 'newyork-2028').registration_closes, '2028-10-28T16:00:00.000Z');
  assert.equal(config(h, 'newyork-2028').voting_closes, '2028-11-10T23:00:00.000Z');

  // Registrations: own numbers, own age rule, own closing time, no change to phone numbers.
  const kenya = { country: 'Kenya', city: 'Nairobi', mobile: '+254 712 345 678', dob: '2010-01-01' };
  const r = await register(h, 'nairobi-2028', '2028-07-31T19:59:00.000Z', kenya);
  assert.equal(r.data.regNumber, 'LTM-NBO-0001', JSON.stringify(r.data));
  const stored = h.sqlite.prepare("SELECT mobile, age_at_event FROM artists WHERE reg_number = 'LTM-NBO-0001'").get() as Record<string, unknown>;
  assert.deepEqual({ ...stored }, { mobile: '+254712345678', age_at_event: 18 });
  assert.equal((await register(h, 'nairobi-2028', '2028-07-31T20:00:00.000Z', { ...kenya, stageName: 'Too Late' })).status, 409);
  const tooYoung = await register(h, 'newyork-2028', when['newyork-2028'], { country: 'United States', dob: '2011-01-01', mobile: '+1 212 555 0100' });
  assert.ok(tooYoung.data.fields?.dob.includes('18–40'));
  const second = await register(h, 'newyork-2028', when['newyork-2028'], { country: 'United States', dob: '2000-01-01', mobile: '+1 212 555 0100' });
  assert.equal(second.data.regNumber, 'LTM-NYC-0001', JSON.stringify(second.data));

  assert.equal(snapshot(h, 'cdo-2027'), cdo, 'CDO 2027 is untouched');
  assert.ok((await text(h, '/cdo-2027/register', TIMES.registration)).includes('₱25,000'));
});

test('voting days follow each event’s own midnight, including when the clocks change', async () => {
  const h = setup();
  await createOpen(h, 'newyork-2028', NEW_YORK);
  const id = 'newyork-2028';
  assert.equal((await register(h, id, '2028-10-01T15:00:00.000Z', { stageName: 'Harbor Light', country: 'United States', mobile: '+1 212 555 0100' })).status, 200);
  const artist = (h.sqlite.prepare('SELECT id FROM artists WHERE event_id = ?').get(id) as { id: string }).id;
  assert.ok(loc(await post(h, `/admin/e/${id}/a/${artist}/approve`, {}, '2028-10-29T15:00:00.000Z')).includes('approved=1'));

  const jsonHeaders = { 'Content-Type': 'application/json' };
  const jar: Record<string, string> = {};
  const start = '2028-11-05T03:30:00.000Z'; // Saturday Nov 4, 11:30 PM in New York (UTC-4)
  absorbCookies(await h.request(`/api/events/${id}/voter/me`, { now: start, cookies: jar }), jar);
  const sent = (await (await h.request(`/api/events/${id}/voter/email-start`, { method: 'POST', now: start, cookies: jar, headers: jsonHeaders, body: JSON.stringify({ email: 'voter@example.com' }) })).json()) as { devCode: string };
  absorbCookies(await h.request(`/api/events/${id}/voter/email-verify`, { method: 'POST', now: start, cookies: jar, headers: jsonHeaders, body: JSON.stringify({ email: 'voter@example.com', code: sent.devCode }) }), jar);
  const vote = async (now: string) => {
    const res = await h.request(`/api/events/${id}/vote`, { method: 'POST', now, cookies: jar, headers: jsonHeaders, body: JSON.stringify({ slug: 'harbor-light' }) });
    return { status: res.status, data: (await res.json()) as { nextVoteAt?: string; error?: string } };
  };
  const first = await vote(start);
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.nextVoteAt, '2028-11-05T04:00:00.000Z');
  assert.equal((await vote('2028-11-05T04:30:00.000Z')).status, 200); // Sunday, 12:30 AM
  // Sunday has 25 hours: 04:30Z is still Sunday 11:30 PM because New York is now UTC-5.
  const again = await vote('2028-11-06T04:30:00.000Z');
  assert.equal(again.status, 409);
  assert.equal(again.data.nextVoteAt, '2028-11-06T05:00:00.000Z');
  assert.ok(again.data.error?.includes('midnight Eastern Time'));
  assert.equal((await vote('2028-11-06T05:30:00.000Z')).status, 200);
  const days = h.sqlite.prepare('SELECT vote_day FROM votes ORDER BY id').all().map((v) => (v as { vote_day: string }).vote_day);
  assert.deepEqual(days, ['2028-11-04', '2028-11-05', '2028-11-06']);
  // The time zone decides the voting days, so it is fixed once votes exist.
  const moved = await save(h, id, { ...NEW_YORK, status: 'active', timezone: 'America/Los_Angeles' });
  assert.ok((await moved.text()).includes('cannot change after voting has begun'));
});

test('settings: a save from an outdated tab is refused and changes nothing', async () => {
  const h = setup();
  await create(h, 'nairobi-2028', NAIROBI);
  const tabA = version(h, 'nairobi-2028');
  assert.equal((await save(h, 'nairobi-2028', NAIROBI)).status, 303);
  const good = snapshot(h, 'nairobi-2028');
  const stale = await save(h, 'nairobi-2028', { ...NEW_YORK, id_prefix: 'LTM-NBO', prize_label_1: 'Old tab prize', settings_version: tabA });
  assert.equal(stale.status, 200);
  const html = await stale.text();
  assert.ok(html.includes('Nothing was saved') && html.includes('another tab'));
  assert.ok(html.includes('Old tab prize'), 'what was typed is still shown');
  assert.ok(html.includes(`name="settings_version" value="${tabA}"`), 'saving the refused form again is refused again');
  assert.equal(snapshot(h, 'nairobi-2028'), good);
  // A form without a version counts as outdated too.
  assert.equal((await save(h, 'nairobi-2028', { ...NEW_YORK, settings_version: '' })).status, 200);
  assert.equal(snapshot(h, 'nairobi-2028'), good);

  // Two saves at the same moment: exactly one is stored, completely.
  const both = await Promise.all([
    save(h, 'nairobi-2028', { ...NAIROBI, venue: 'Hall A', prize_amount_1: '111' }),
    save(h, 'nairobi-2028', { ...NAIROBI, venue: 'Hall B', prize_amount_1: '222' }),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 303]);
  const pair = [row(h, 'nairobi-2028').venue, (prizes(h, 'nairobi-2028')[0] as unknown as { amount: number }).amount];
  assert.deepEqual(pair, both[0].status === 303 ? ['Hall A', 111] : ['Hall B', 222]);
  assert.equal((h.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event_id = 'nairobi-2028' AND action = 'event.settings'").get() as { n: number }).n, 2);
});

test('settings: a refused save keeps everything that was typed, including prizes and dates', async () => {
  const h = setup();
  await create(h, 'nairobi-2028', NAIROBI);
  await save(h, 'nairobi-2028', NAIROBI);
  const before = snapshot(h, 'nairobi-2028');
  const res = await save(h, 'nairobi-2028', { ...NAIROBI, name: 'Typed Name', venue: 'Typed Venue', starts_at: '2028-09-09T10:30', prize_label_1: 'Typed Prize', prize_amount_1: '777', messenger_url: 'https://evil.example/' });
  assert.equal(res.status, 200);
  const html = await res.text();
  for (const s of ['messenger_url must be', 'value="Typed Name"', 'value="Typed Venue"', 'value="2028-09-09T10:30"', 'value="Typed Prize"', 'value="777"', 'value="2028-07-31T23:00"']) assert.ok(html.includes(s), s);
  assert.equal(snapshot(h, 'nairobi-2028'), before);
  for (const [fields, message] of [
    [{ prize_amount_1: '25.50' }, 'whole amount'], [{ prize_amount_2: '' }, 'Prize 2 needs'], [{ currency: 'shillings' }, 'Currency must be a 3-letter code'],
    [{ timezone: 'EAT' }, 'The time zone must be a Region/City name'], [{ min_age: '30' }, 'Age range'], [{ voting_opens: '2028-07-01T09:00' }, 'before voting opens'],
  ] as [Record<string, string>, string][]) {
    const bad = await save(h, 'nairobi-2028', { ...NAIROBI, ...fields });
    assert.equal(bad.status, 200, message);
    assert.ok((await bad.text()).includes(message), message);
  }
  assert.equal(snapshot(h, 'nairobi-2028'), before);
});

test('registration prefixes are unique across events and fixed after the first registration', async () => {
  const h = setup();
  assert.ok(loc(await create(h, 'nairobi-2028', { ...NAIROBI, id_prefix: 'ltm-cdo' })).includes('already used by Light The Mic CDO 2027'));
  assert.equal(row(h, 'nairobi-2028'), undefined);
  for (const id of ['privacy', 'data-deletion', 'admin', 'rules']) assert.ok(loc(await create(h, id, NAIROBI)).includes('Invalid event id'), id);
  await createOpen(h, 'nairobi-2028', NAIROBI);
  assert.ok((await (await save(h, 'nairobi-2028', { ...NAIROBI, status: 'active', id_prefix: 'LTM-CDO' })).text()).includes('already used'));
  assert.equal((await save(h, 'nairobi-2028', { ...NAIROBI, status: 'active', id_prefix: 'LTM-KE' })).status, 303);
  const r = await register(h, 'nairobi-2028', '2028-07-01T09:00:00.000Z', { stageName: 'Rules', country: 'Kenya', mobile: '+254 712 345 678', dob: '2008-01-01' });
  assert.equal(r.data.regNumber, 'LTM-KE-0001', JSON.stringify(r.data));
  assert.ok((await (await save(h, 'nairobi-2028', { ...NAIROBI, status: 'active', id_prefix: 'LTM-NBO' })).text()).includes('cannot change after the first registration'));
  // An artist called "Rules" cannot take the address of the rules page.
  assert.equal((h.sqlite.prepare("SELECT slug FROM artist_profiles WHERE stage_name = 'Rules'").get() as { slug: string }).slug, 'rules-artist');
});

test('home page: one open event opens directly, several are listed, private tests are never shown', async () => {
  const empty = setup({}, { devSeed: false });
  assert.ok((await text(empty, '/', TIMES.registration)).includes('No competition is open'));
  const h = setup();
  assert.equal((await h.request('/', {})).headers.get('Location'), '/cdo-2027');
  const { listed: _listed, ...unlisted } = NEW_YORK;
  await createOpen(h, 'newyork-2028', unlisted);
  assert.equal((await h.request('/', {})).headers.get('Location'), '/cdo-2027');
  await createOpen(h, 'nairobi-2028', NAIROBI);
  const home = await text(h, '/', TIMES.registration);
  assert.ok(home.includes('Light The Mic CDO 2027') && home.includes('Light The Mic Nairobi 2028'));
  assert.ok(!home.includes('New York'));
});

test('coordinator: reviews one event, and cannot touch settings, votes, results, users or other events', async () => {
  const h = setup();
  const COORD = 'coordinator@example.org';
  const as = (path: string, fields?: Record<string, string>) =>
    h.request(path, { admin: COORD, now: TIMES.registration, ...(fields ? { method: 'POST', body: new URLSearchParams(fields) } : {}) });
  // As in production. Without these links the dashboard shows a notice that points to Settings.
  h.sqlite.exec(`UPDATE events SET config = json_set(config, '$.facebook_page_url', 'https://www.facebook.com/lightthemic/', '$.messenger_url', 'https://m.me/lightthemic') WHERE id = 'cdo-2027'`);
  const person = { op: 'add', email: COORD, name: 'Coordinator', role: 'coordinator', notify_new: 'on' };
  assert.ok(loc(await post(h, '/admin/users', { ...person, event_id: '*' })).includes('choose one event'));
  assert.equal((await as('/admin')).status, 403, 'no account yet');
  assert.ok(loc(await post(h, '/admin/users', { ...person, event_id: 'cdo-2027' })).includes('Added coordinator'));
  assert.throws(() => h.sqlite.exec(`INSERT INTO role_assignments VALUES ('${COORD}', '*', 'coordinator', 0, 'x')`), /CHECK/);
  await createOpen(h, 'nairobi-2028', NAIROBI);

  const minor = { stageName: 'Young Singer', dob: '2010-03-03', guardianName: 'Lorna Reyes', guardianRelationship: 'Mother', guardianMobile: '09181234567', guardianConsent: 'on' };
  assert.equal((await register(h, 'cdo-2027', TIMES.registration, minor)).data.regNumber, 'LTM-CDO-0001');
  const other = await register(h, 'nairobi-2028', '2028-07-01T09:00:00.000Z', { stageName: 'Amani', country: 'Kenya', mobile: '+254 712 345 678', dob: '2008-01-01' });
  assert.equal(other.data.regNumber, 'LTM-NBO-0001', JSON.stringify(other.data));
  const artist = (event: string) => (h.sqlite.prepare('SELECT id FROM artists WHERE event_id = ?').get(event) as { id: string }).id;
  const [id, otherId] = [artist('cdo-2027'), artist('nairobi-2028')];

  // Her work: applications, guardian consent, approval, communication and promotional materials.
  assert.equal((await as('/admin')).headers.get('Location'), '/admin/e/cdo-2027');
  assert.equal((await as('/admin/e/cdo-2027/applications')).headers.get('Location'), '/admin/e/cdo-2027');
  const list = await (await as('/admin/e/cdo-2027')).text();
  assert.ok(list.includes('Young Singer') && list.includes('/promo"'));
  for (const hidden of ['/votes"', '/results"', '/settings"', '/export"', '/judge"', '/admin/users"']) assert.ok(!list.includes(hidden), hidden);
  for (const path of ['promo', 'audit', `a/${id}`]) assert.equal((await as(`/admin/e/cdo-2027/${path}`)).status, 200, path);
  assert.equal((await as(`/media/photo/${id}`)).status, 200);
  assert.ok(loc(await as(`/admin/e/cdo-2027/a/${id}/approve`, {})).includes('guardian consent has not been verified'));
  const guardian = h.sqlite.prepare('SELECT id FROM guardians WHERE artist_id = ?').get(id) as { id: number };
  assert.ok(loc(await as(`/admin/e/cdo-2027/a/${id}/guardian`, { guardian_id: String(guardian.id), method: 'call' })).includes('consent verified'));
  assert.ok(loc(await as(`/admin/e/cdo-2027/a/${id}/contact`, { contact_status: 'connected' })).includes('Communication saved'));
  assert.ok(loc(await as(`/admin/e/cdo-2027/a/${id}/approve`, {})).includes('Approved'));

  // Everything else is refused, and nothing changes.
  const state = () => JSON.stringify(['events', 'prizes', 'votes', 'voters', 'artists', 'admin_users', 'role_assignments', 'audit_log'].map((t) => h.sqlite.prepare(`SELECT * FROM ${t}`).all()));
  const before = state();
  const denied = ['/admin/users', ...['settings', 'open', 'votes', 'results', 'judge', 'export', 'export/artists.csv'].map((p) => `/admin/e/cdo-2027/${p}`),
    ...['', '/applications', '/promo', '/settings', `/a/${otherId}`].map((p) => `/admin/e/nairobi-2028${p}`), `/admin/e/cdo-2027/a/${otherId}`];
  for (const path of denied) {
    assert.equal((await as(path)).status, 403, path);
    assert.equal((await as(path, { op: 'add', confirm: 'on', status: 'draft', settings_version: version(h, 'cdo-2027') })).status, 403, `POST ${path}`);
  }
  assert.equal((await as(`/admin/e/nairobi-2028/a/${otherId}/approve`, {})).status, 403);
  assert.equal((await as('/admin/api/e/_new/create', { id: 'mine-2028', name: 'Mine' })).status, 403);
  assert.equal((await as(`/admin/api/e/nairobi-2028/a/${otherId}/comm`, {})).status, 403);
  assert.equal(state(), before);
});

test('CDO 2027 can open only after its rules are added, and adding them changes nothing else', async () => {
  const h = setup({}, { devSeed: false });
  h.sqlite.exec(`INSERT INTO admin_users (email, name, active, created_at) VALUES ('${SUPER}', 'Super', 1, 'x');
    INSERT INTO role_assignments (email, event_id, role, notify_new, created_at) VALUES ('${SUPER}', '*', 'super_admin', 0, 'x');`);
  const before = { row: row(h, 'cdo-2027'), config: config(h, 'cdo-2027'), prizes: prizes(h, 'cdo-2027') };
  const review = await text2(h, '/admin/e/cdo-2027/open');
  assert.equal(review.split('<li>Competition rules</li>').length, 2);
  assert.ok(!review.includes('<li>Currency</li>') && !review.includes('<li>Time zone</li>'));
  assert.ok(loc(await open(h, 'cdo-2027')).includes('cannot open yet'));

  const rules = readFileSync(join(import.meta.dirname, '..', 'content', 'cdo-2027-rules.txt'), 'utf8');
  assert.equal((await save(h, 'cdo-2027', { rules, email_voting_enabled: 'on' })).status, 303);
  const after = config(h, 'cdo-2027');
  for (const [k, v] of Object.entries(before.config)) assert.deepEqual(after[k], v, k);
  assert.deepEqual(prizes(h, 'cdo-2027'), before.prizes);
  for (const k of ['status', 'starts_at', 'timezone', 'utc_offset_minutes', 'name', 'venue', 'id_prefix']) assert.equal(row(h, 'cdo-2027')[k], before.row[k], k);
  assert.ok((await text2(h, '/admin/e/cdo-2027/open')).includes('Open event to the public'));
  assert.equal(row(h, 'cdo-2027').status, 'draft', 'reviewing does not open the event');
  restore();
});
