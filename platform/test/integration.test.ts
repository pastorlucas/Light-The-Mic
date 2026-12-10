// End-to-end test of every phase against the real Worker code (Node SQLite as D1, in-memory R2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveEnvironment, nowFor } from '../src/lib/http.ts';
import { REGISTRATIONS_PER_IP_PER_HOUR } from '../src/routes/participant.ts';
import { registrationKeys, stageNameKey } from '../src/lib/db.ts';
import { absorbCookies, fakeJpeg, freshIp, loc, quiet, regForm, setup, stubNetwork, TIMES } from './harness.ts';

stubNetwork();
const restore = quiet();
const h = setup();
const SUPER = 'admin@example.org';
const CDO_ADMIN = 'cdo-admin@example.org';
const JUDGE1 = 'judge1@example.org';
const JUDGE2 = 'judge2@example.org';

const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

let mobileCounter = 0;
/** A distinct Philippine mobile number for each simulated applicant (unless a test sets one). */
const uniqueMobile = () => `0917 ${String(2000000 + ++mobileCounter).slice(0, 3)} ${String(2000000 + mobileCounter).slice(3)}`;

async function register(key: string, o: Record<string, string | undefined> = {}, members: unknown[] = [], now = TIMES.registration, ip = freshIp()) {
  // Each simulated applicant uses their own connection and phone; the per-IP limit and duplicate checks have their own tests.
  const res = await h.request('/api/events/cdo-2027/register', { method: 'POST', body: regForm({ mobile: uniqueMobile(), ...o }, members), now, ip });
  const data = (await res.json()) as { ok?: boolean; regNumber?: string; statusUrl?: string; error?: string; duplicate?: string; fields?: Record<string, string> };
  // Only real registrations return a private status link (the honeypot reply deliberately does not).
  if (data.statusUrl?.includes('/s/')) {
    const token = data.statusUrl.split('/s/')[1].split('?')[0];
    tokens[key] = token;
    const row = h.sqlite.prepare('SELECT id FROM artists WHERE reg_number = ?').get(data.regNumber!) as { id: string };
    ids[key] = row.id;
  }
  return { res, data };
}

async function adminPost(path: string, fields: Record<string, string | string[]>, admin = CDO_ADMIN, now = TIMES.registration) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  return h.request(path, { method: 'POST', body: fd, admin, now });
}

const artistRow = (key: string) => h.sqlite.prepare('SELECT a.status, a.contact_status, p.published, p.slug, p.video_status FROM artists a JOIN artist_profiles p ON p.artist_id = a.id WHERE a.id = ?').get(ids[key]) as Record<string, string | number>;

test('phase 1: registration page and public event JSON', async () => {
  const page = await h.request('/cdo-2027/register', { now: TIMES.registration });
  assert.equal(page.status, 200);
  const body = await page.text();
  assert.ok(body.includes('Submit my registration'));
  assert.ok(body.includes('₱25,000'));
  const j = await h.request('/api/events/cdo-2027/public', { now: TIMES.registration, headers: { Origin: 'https://lightthemic.com' } });
  const data = (await j.json()) as { phase: string; totalPrizes: number; facebookPageUrl: string };
  assert.equal(data.phase, 'registration');
  assert.equal(data.totalPrizes, 35000);
  assert.equal(j.headers.get('Access-Control-Allow-Origin'), 'https://lightthemic.com');
});

test('phase 1: registrations get sequential LTM-CDO numbers', async () => {
  const a = await register('solo', { stageName: 'Grace Notes', contactName: 'Maria Santos', email: 'maria@example.com' });
  assert.equal(a.res.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.regNumber, 'LTM-CDO-0001');
  const b = await register('minor', {
    stageName: 'Young Psalmist', contactName: 'Paolo Reyes', dob: '2010-06-01',
    guardianName: 'Lorna Reyes', guardianRelationship: 'Mother', guardianMobile: '09181234567', guardianEmail: 'lorna@example.com', guardianConsent: 'on',
  });
  assert.equal(b.data.regNumber, 'LTM-CDO-0002', JSON.stringify(b.data));
  const g = await register('group', { stageName: 'Living Water Band', isGroup: '1', category: 'Group / Band', guardianConsent: 'on' }, [
    { name: 'Ben Cruz', dob: '1998-02-02' },
    { name: 'Kid Cruz', dob: '2010-09-09', guardianName: 'Rosa Cruz', guardianRelationship: 'Mother', guardianMobile: '09201234567' },
  ]);
  assert.equal(g.data.regNumber, 'LTM-CDO-0003', JSON.stringify(g.data));
  for (const [k, name] of [['d', 'Daniel Sings'], ['e', 'Esther Voice'], ['f', 'Faith Rap'], ['gg', 'Gideon Keys']]) {
    const r = await register(k, { stageName: name, videoUrl: 'https://www.facebook.com/watch/?v=1234567890123' });
    assert.equal(r.res.status, 200, JSON.stringify(r.data));
  }
  assert.equal(h.sqlite.prepare('SELECT reg_seq FROM events').get()!.reg_seq, 7);
  const guardians = h.sqlite.prepare('SELECT COUNT(*) AS n FROM guardians').get() as { n: number };
  assert.equal(guardians.n, 2);
  // Admin alert + artist confirmation + guardian email were recorded.
  const kinds = (h.sqlite.prepare('SELECT kind FROM notifications').all() as { kind: string }[]).map((x) => x.kind);
  assert.ok(kinds.includes('received'));
  assert.ok(kinds.includes('guardian_verify:guardian'));
  assert.ok(kinds.includes('admin_new'));
});

test('phase 1: validation, honeypot, closed registration', async () => {
  const old = await register('x1', { dob: '1980-01-01' });
  assert.equal(old.res.status, 422);
  assert.ok(old.data.fields?.dob);
  const noContact = await register('x2', { mobile: '', email: '' });
  assert.ok(noContact.data.fields?.mobile);
  const badVideo = await register('x3', { videoUrl: 'https://vimeo.com/1' });
  assert.ok(badVideo.data.fields?.videoUrl);
  const missingYt = await register('x4', { videoUrl: 'https://youtu.be/NOTFOUND000' });
  assert.ok(missingYt.data.fields?.videoUrl);
  const noPhoto = await h.request('/api/events/cdo-2027/register', { method: 'POST', body: regForm({}, [], null), now: TIMES.registration });
  assert.equal(noPhoto.status, 422);
  const bot = await register('x5', { website: 'spam' });
  assert.equal(bot.data.ok, true);
  assert.equal(h.sqlite.prepare('SELECT reg_seq FROM events').get()!.reg_seq, 7);
  // Per-connection limit: 100 registration attempts per hour (e.g. a whole youth group on one church Wi-Fi),
  // then 429. It is checked before validation, so nothing is stored.
  assert.equal(REGISTRATIONS_PER_IP_PER_HOUR, 100);
  const sharedIp = freshIp();
  for (let i = 0; i < 100; i++) {
    const r = await register(`rl${i}`, { dob: '1980-01-01' }, [], TIMES.registration, sharedIp);
    assert.equal(r.res.status, 422, `attempt ${i + 1}`);
  }
  const limited = await register('rl100', {}, [], TIMES.registration, sharedIp);
  assert.equal(limited.res.status, 429);
  // The limit resets after an hour.
  const nextHour = await register('rl-next', { dob: '1980-01-01' }, [], new Date(Date.parse(TIMES.registration) + 3601000).toISOString(), sharedIp);
  assert.equal(nextHour.res.status, 422);
  assert.equal(h.sqlite.prepare('SELECT reg_seq FROM events').get()!.reg_seq, 7);
  const closed = await register('x6', {}, [], TIMES.reviewWindow);
  assert.equal(closed.res.status, 409);
  const closedPage = await (await h.request('/cdo-2027/register', { now: TIMES.reviewWindow })).text();
  assert.ok(closedPage.includes('Registration is not open'));
});

test('phase 1: duplicate registrations are refused (one entry per artist or group)', async () => {
  // Same stage name, ignoring case, spacing and punctuation.
  const sameName = await register('dup1', { stageName: '  grace   NOTES! ' });
  assert.equal(sameName.res.status, 409, JSON.stringify(sameName.data));
  assert.equal(sameName.data.duplicate, 'stageName');
  assert.ok(sameName.data.fields?.stageName);
  // Same solo artist under a new stage name: same date of birth and same email (case-insensitive).
  // The same solo artist under a new stage name: same full name (any case/spacing/accents), date of birth and email.
  const samePerson = await register('dup2', { stageName: 'Maria Again', contactName: '  maria   SANTOS ', email: 'MARIA@example.com', mobile: '' });
  assert.equal(samePerson.res.status, 409, JSON.stringify(samePerson.data));
  assert.equal(samePerson.data.duplicate, 'person');
  // ...or the same mobile number, written differently.
  const soloMobile = (h.sqlite.prepare('SELECT mobile FROM artists WHERE id = ?').get(ids.solo) as { mobile: string }).mobile;
  const sameMobile = await register('dup3', { stageName: 'Maria Third Try', contactName: 'María Santos', mobile: soloMobile.replace('+63', '0') });
  assert.equal(sameMobile.data.duplicate, 'person', JSON.stringify(sameMobile.data));
  // Nothing was stored for the refused attempts.
  assert.equal((h.sqlite.prepare("SELECT COUNT(*) AS n FROM artist_profiles WHERE stage_name LIKE 'Maria%'").get() as { n: number }).n, 0);

  // Keys held at database level: a solo entry holds its name + person keys; a group entry holds only its name.
  const keysOf = (id: string) => (h.sqlite.prepare('SELECT kind FROM registration_keys WHERE artist_id = ? ORDER BY kind').all(id) as { kind: string }[]).map((k) => k.kind);
  assert.deepEqual(keysOf(ids.solo), ['person', 'person', 'stageName']);
  assert.deepEqual(keysOf(ids.group), ['stageName']);
});

test('phase 1: legitimate entries that share people or contact details are accepted', async () => {
  const solo = h.sqlite.prepare('SELECT contact_name, date_of_birth, mobile, email FROM artists WHERE id = ?').get(ids.solo) as Record<string, string>;
  const withdraw = async (key: string) => {
    const fd = new FormData();
    fd.append('withdraw', '1');
    const r = await h.request(`/api/s/${tokens[key]}/preferences`, { method: 'POST', body: fd, now: TIMES.registration });
    assert.equal(r.status, 200, `withdraw ${key}`);
  };
  // A solo artist may also enter as the contact person of a group, with exactly the same details...
  const sameLeader = await register('soloAlsoGroup', {
    stageName: 'Grace Notes Trio', isGroup: '1', category: 'Group / Band',
    contactName: solo.contact_name, dob: solo.date_of_birth, mobile: solo.mobile.replace('+63', '0'), email: solo.email,
  }, [{ name: 'Ana Lim', dob: '1999-03-03' }, { name: 'Ben Lim', dob: '2001-04-04' }]);
  assert.equal(sameLeader.res.status, 200, JSON.stringify(sameLeader.data));
  // ...or perform as a member of someone else's group.
  const asMember = await register('soloAsMember', { stageName: 'Psalm Collective', isGroup: '1', category: 'Group / Band' }, [
    { name: solo.contact_name, dob: solo.date_of_birth },
  ]);
  assert.equal(asMember.res.status, 200, JSON.stringify(asMember.data));
  // One youth leader may be the contact for two different groups.
  const leader = { contactName: 'Pastor Ruel Gomez', dob: '1992-08-08', mobile: '09175550000', email: 'ruel@example.org', isGroup: '1', category: 'Group / Band' };
  const g1 = await register('leaderG1', { ...leader, stageName: 'Kingdom Youth Band' }, [{ name: 'Joy Uy', dob: '2003-01-01' }]);
  const g2 = await register('leaderG2', { ...leader, stageName: 'Kingdom Youth Dancers' }, [{ name: 'Lea Uy', dob: '2004-02-02' }]);
  assert.equal(g1.res.status, 200, JSON.stringify(g1.data));
  assert.equal(g2.res.status, 200, JSON.stringify(g2.data));
  // Siblings sharing a family phone and email, even twins born the same day, are different people.
  const family = { dob: '2005-07-07', mobile: '09178889999', email: 'santosfamily@example.com' };
  const twinA = await register('twinA', { ...family, stageName: 'Joel Sings', contactName: 'Joel Bautista' });
  const twinB = await register('twinB', { ...family, stageName: 'Joan Sings', contactName: 'Joan Bautista' });
  assert.equal(twinA.res.status, 200, JSON.stringify(twinA.data));
  assert.equal(twinB.res.status, 200, JSON.stringify(twinB.data));
  // Withdrawing releases the database keys, so the name can be registered again.
  await withdraw('twinA');
  assert.equal((h.sqlite.prepare('SELECT COUNT(*) AS n FROM registration_keys WHERE artist_id = ?').get(ids.twinA) as { n: number }).n, 0);
  const reEntry = await register('twinA2', { ...family, stageName: 'Joel Sings', contactName: 'Joel Bautista' });
  assert.equal(reEntry.res.status, 200, JSON.stringify(reEntry.data));
  // Tidy up so later phases see the same field of contestants.
  for (const k of ['soloAlsoGroup', 'soloAsMember', 'leaderG1', 'leaderG2', 'twinB', 'twinA2']) await withdraw(k);
});

test('phase 1: simultaneous duplicate submissions: exactly one is stored (database-level protection)', async () => {
  const photos = () => [...h.r2.store.keys()].filter((k) => k.startsWith('photos/')).length;
  const profiles = (name: string) => (h.sqlite.prepare('SELECT COUNT(*) AS n FROM artist_profiles WHERE stage_name = ?').get(name) as { n: number }).n;

  // 1. Two identical forms sent at the same moment (double tap, two devices).
  const before = photos();
  const [r1, r2] = await Promise.all([
    register('race1', { stageName: 'Simultaneous Praise', contactName: 'Nina Cruz', mobile: '09171112222' }),
    register('race2', { stageName: 'Simultaneous Praise', contactName: 'Nina Cruz', mobile: '09171112222' }),
  ]);
  assert.deepEqual([r1.res.status, r2.res.status].sort(), [200, 409]);
  assert.equal(profiles('Simultaneous Praise'), 1);
  assert.equal(photos(), before + 1, 'the losing submission must not leave a photo behind');

  // 2. Deterministic: another submission commits its keys after our application-level check has passed.
  //    Simulated by inserting the keys directly; findDuplicate() cannot see them, only the UNIQUE constraint can.
  const owner = ids.solo;
  const at = new Date().toISOString();
  h.sqlite.prepare("INSERT INTO registration_keys (event_id, key, kind, artist_id, created_at) VALUES ('cdo-2027', ?, 'stageName', ?, ?)").run(`name:${stageNameKey('Late Commit Band')}`, owner, at);
  const nameRace = await register('race3', { stageName: 'Late Commit Band' });
  assert.equal(nameRace.res.status, 409, JSON.stringify(nameRace.data));
  assert.equal(nameRace.data.duplicate, 'stageName');
  assert.equal(profiles('Late Commit Band'), 0);

  const person = { stageName: 'Rosa Solo', isGroup: false, contactName: 'Rosa Lim', dob: '1998-09-09', mobile: '+639173334444', email: null };
  for (const k of await registrationKeys(h.env, person)) {
    if (k.kind === 'person') h.sqlite.prepare("INSERT INTO registration_keys (event_id, key, kind, artist_id, created_at) VALUES ('cdo-2027', ?, 'person', ?, ?)").run(k.key, owner, at);
  }
  const personRace = await register('race4', { stageName: 'Rosa Solo', contactName: 'Rosa Lim', dob: '1998-09-09', mobile: '0917 333 4444' });
  assert.equal(personRace.res.status, 409, JSON.stringify(personRace.data));
  assert.equal(personRace.data.duplicate, 'person');
  assert.equal(profiles('Rosa Solo'), 0);
  // A group led by the same person is unaffected by that person's solo key.
  const personGroup = await register('race5', { stageName: 'Rosa And Friends', isGroup: '1', category: 'Group / Band', contactName: 'Rosa Lim', dob: '1998-09-09', mobile: '0917 333 4444' }, [{ name: 'Tess Lim', dob: '2000-10-10' }]);
  assert.equal(personGroup.res.status, 200, JSON.stringify(personGroup.data));
  assert.equal(photos(), before + 2);

  // Clean up the simulated rows and test entries.
  h.sqlite.prepare('DELETE FROM registration_keys WHERE artist_id = ? AND created_at = ?').run(owner, at);
  for (const k of ['race1', 'race2', 'race5']) {
    if (!tokens[k]) continue;
    const fd = new FormData();
    fd.append('withdraw', '1');
    await h.request(`/api/s/${tokens[k]}/preferences`, { method: 'POST', body: fd, now: TIMES.registration });
  }
  assert.deepEqual((h.sqlite.prepare('SELECT kind FROM registration_keys WHERE artist_id = ? ORDER BY kind').all(owner) as { kind: string }[]).map((k) => k.kind), ['person', 'person', 'stageName']);
});

test('phase 1: confirmation page shows registration number, status link and intro message', async () => {
  const res = await h.request(`/s/${tokens.solo}?welcome=1`, { now: TIMES.registration });
  const body = await res.text();
  assert.equal(res.status, 200);
  assert.ok(body.includes('REGISTRATION RECEIVED'));
  assert.ok(body.includes('LTM-CDO-0001'));
  assert.ok(body.includes(`/s/${tokens.solo}`));
  assert.ok(body.includes('My registration number is LTM-CDO-0001'));
  assert.ok(body.includes('not required'));
  assert.equal((await h.request('/s/invalidtoken1234567890abcdef', {})).status, 404);
});

test('phase 1: photos are private until approval', async () => {
  assert.equal((await h.request(`/media/photo/${ids.solo}`, {})).status, 404);
  assert.equal((await h.request(`/media/photo/${ids.solo}?t=${tokens.solo}`, {})).status, 200);
  assert.equal((await h.request(`/media/photo/${ids.solo}`, { admin: CDO_ADMIN })).status, 200);
});

test('phase 1: admin access is restricted by role and event', async () => {
  assert.equal((await h.request('/admin/e/cdo-2027', {})).status, 403);
  assert.equal((await h.request('/admin/e/cdo-2027', { admin: 'stranger@example.org' })).status, 403);
  const dash = await h.request('/admin/e/cdo-2027', { admin: CDO_ADMIN, now: TIMES.registration });
  assert.equal(dash.status, 200);
  assert.ok((await dash.text()).includes('Grace Notes'));
  assert.equal((await h.request(`/admin/e/cdo-2027/a/${ids.solo}`, { admin: JUDGE1 })).status, 403);
  // A second event created by the super admin is invisible to the CDO administrator.
  const create = await adminPost('/admin/api/e/_new/create', { id: 'davao-2028', name: 'Light The Mic Davao 2028', short_name: 'Davao 2028', city: 'Davao', country: 'Philippines', venue: 'TBA', id_prefix: 'LTM-DVO', copy_from: 'cdo-2027' }, SUPER);
  assert.equal(create.status, 303);
  assert.equal((await h.request('/admin/e/davao-2028', { admin: CDO_ADMIN })).status, 403);
  assert.equal((await h.request('/admin/e/davao-2028', { admin: SUPER })).status, 200);
  // Cross-origin POSTs are rejected.
  const evil = await h.request(`/admin/e/cdo-2027/a/${ids.solo}/approve`, { method: 'POST', admin: CDO_ADMIN, headers: { Origin: 'https://evil.example' }, now: TIMES.registration });
  assert.equal(evil.status, 403);
  assert.equal(artistRow('solo').status, 'submitted');
  // Same-origin posts that are not HTML forms (empty body, JSON) are refused without side effects.
  const empty = await h.request(`/admin/e/cdo-2027/a/${ids.solo}/approve`, { method: 'POST', admin: CDO_ADMIN, now: TIMES.registration });
  assert.equal(empty.status, 415);
  const jsonPost = await h.request(`/admin/e/cdo-2027/a/${ids.solo}/approve`, { method: 'POST', admin: CDO_ADMIN, now: TIMES.registration, headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(jsonPost.status, 415);
  assert.equal(artistRow('solo').status, 'submitted');
});

test('phase 1: settings store the Facebook page and Messenger URLs', async () => {
  const page = await (await h.request('/admin/e/cdo-2027/settings', { admin: CDO_ADMIN })).text();
  assert.ok(page.includes('Official Facebook page URL'));
  const fd: Record<string, string> = {
    facebook_page_url: 'https://www.facebook.com/lightthemic', messenger_url: 'https://m.me/lightthemic', page_inbox_url: 'https://business.facebook.com/latest/inbox',
    recruitment_url: 'https://lightthemic.com/CDO/artists/', name: 'Light The Mic CDO 2027', short_name: 'CDO 2027', city: 'Cagayan de Oro',
    venue: 'Misamis Oriental General Comprehensive High School', starts_at: '2027-01-29T18:00', status: 'active',
    registration_opens: '', registration_closes: '2027-01-11T12:00', correction_closes: '2027-01-11T16:00', voting_opens: '2027-01-11T18:00', voting_closes: '2027-01-22T18:00',
    timezone_label: 'PHT', age_reference_date: '2027-01-29', min_age: '16', max_age: '35', group_max_members: '10', video_max_minutes: '5',
    categories: 'Vocal Solo\nGroup / Band\nRap / Spoken Word\nInstrumental\nDance / Movement\nOther', public_finalists: '2', judge_finalists: '3',
    email_voting_enabled: 'on', ip_votes_per_hour_flag: '40', device_voters_flag: '3', consent_version: '2026-12-v1', safeguarding_note: 'Contact the guardian first.',
    prize_label_1: 'Grand Prize', prize_amount_1: '25000', prize_label_2: 'Second Place', prize_amount_2: '8000', prize_label_3: 'Third Place', prize_amount_3: '2000',
  };
  const res = await adminPost('/admin/e/cdo-2027/settings', fd);
  assert.equal(res.status, 303, await res.text());
  const cfg = JSON.parse((h.sqlite.prepare("SELECT config FROM events WHERE id = 'cdo-2027'").get() as { config: string }).config);
  assert.equal(cfg.facebook_page_url, 'https://www.facebook.com/lightthemic');
  assert.equal(cfg.voting_closes, '2027-01-22T10:00:00.000Z');
  assert.equal(cfg.late_approval_joins_voting, false);
  const status = await (await h.request(`/s/${tokens.solo}`, { now: TIMES.registration })).text();
  assert.ok(status.includes('https://m.me/lightthemic'));
  assert.ok(status.includes('Follow Light The Mic on Facebook'));
  const bad = await adminPost('/admin/e/cdo-2027/settings', { ...fd, messenger_url: 'https://evil.example/' });
  assert.equal(bad.status, 200);
  assert.ok((await bad.text()).includes('messenger_url must be'));
});

test('phase 1: review: guardian verification blocks approval of minors', async () => {
  const blocked = await adminPost(`/admin/e/cdo-2027/a/${ids.minor}/approve`, {});
  assert.ok(loc(blocked).includes('guardian consent has not been verified'));
  assert.equal(artistRow('minor').status, 'submitted');
  const g = h.sqlite.prepare('SELECT id FROM guardians WHERE artist_id = ?').get(ids.minor) as { id: number };
  await adminPost(`/admin/e/cdo-2027/a/${ids.minor}/guardian`, { guardian_id: String(g.id), method: 'call', note: 'Spoke with mother' });
  const ok = await adminPost(`/admin/e/cdo-2027/a/${ids.minor}/approve`, {});
  assert.ok((ok.headers.get('Location') || '').includes('approved=1'));
  assert.equal(artistRow('minor').status, 'approved');
  assert.equal(artistRow('minor').published, 1);
});

test('phase 1: request correction, artist resubmits, then approval', async () => {
  await adminPost(`/admin/e/cdo-2027/a/${ids.solo}/correction`, { message: 'Please use a clearer photo.' });
  assert.equal(artistRow('solo').status, 'needs_correction');
  const page = await (await h.request(`/s/${tokens.solo}`, { now: TIMES.registration })).text();
  assert.ok(page.includes('Please use a clearer photo.'));
  assert.ok(page.includes('Update your application'));
  const fd = new FormData();
  // A correction cannot rename the entry to another artist's stage name.
  const clash = new FormData();
  for (const [k, v] of Object.entries({ mode: 'correction', stageName: 'Daniel Sings', category: 'Vocal Solo', videoUrl: 'https://youtu.be/dQw4w9WgXcQ', bio: 'Updated biography about my worship ministry.', city: 'Cagayan de Oro', facebookContact: 'Maria Santos', mobile: '09171234567', email: 'maria@example.com' })) clash.append(k, v);
  const clashRes = await h.request(`/api/s/${tokens.solo}/update`, { method: 'POST', body: clash, now: TIMES.registration });
  assert.equal(clashRes.status, 409);
  assert.equal(artistRow('solo').status, 'needs_correction');
  for (const [k, v] of Object.entries({ mode: 'correction', stageName: 'Grace Notes', category: 'Vocal Solo', videoUrl: 'https://youtu.be/dQw4w9WgXcQ', bio: 'Updated biography about my worship ministry.', city: 'Cagayan de Oro', facebookContact: 'Maria Santos', mobile: '09171234567', email: 'maria@example.com' })) fd.append(k, v);
  fd.append('photo', fakeJpeg(5000), 'new.jpg');
  const res = await h.request(`/api/s/${tokens.solo}/update`, { method: 'POST', body: fd, now: TIMES.registration });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(artistRow('solo').status, 'resubmitted');
  // Corrections are refused after the Jan 11 4 PM deadline.
  await adminPost(`/admin/e/cdo-2027/a/${ids.d}/correction`, { message: 'Fix bio' });
  const late = await h.request(`/api/s/${tokens.d}/update`, { method: 'POST', body: fd, now: TIMES.afterCorrections });
  assert.equal(late.status, 409);
  for (const k of ['solo', 'group', 'd', 'e', 'f']) {
    if (k === 'group') {
      for (const g of h.sqlite.prepare('SELECT id FROM guardians WHERE artist_id = ?').all(ids.group) as { id: number }[]) {
        await adminPost(`/admin/e/cdo-2027/a/${ids.group}/guardian`, { guardian_id: String(g.id), method: 'messenger' });
      }
    }
    const r = await adminPost(`/admin/e/cdo-2027/a/${ids[k]}/approve`, {}, CDO_ADMIN, TIMES.reviewWindow);
    assert.ok((r.headers.get('Location') || '').includes('approved=1'), `${k}: ${loc(r)}`);
  }
});

test('phase 1: contact tracking and Messenger template logging', async () => {
  const detail = await (await h.request(`/admin/e/cdo-2027/a/${ids.minor}`, { admin: CDO_ADMIN, now: TIMES.reviewWindow })).text();
  assert.ok(detail.includes('Ready-to-copy Messenger messages'));
  assert.ok(detail.includes('Lorna Reyes'));
  assert.ok(detail.includes('Safeguarding'));
  const log = await h.request(`/admin/api/e/cdo-2027/a/${ids.minor}/comm`, { method: 'POST', admin: CDO_ADMIN, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ template: 'approved', recipient: 'guardian' }) });
  assert.equal(log.status, 200);
  assert.equal(artistRow('minor').contact_status, 'awaiting_reply');
  await adminPost(`/admin/e/cdo-2027/a/${ids.minor}/contact`, { contact_status: 'connected', channel: 'messenger', direction: 'inbound', recipient: 'guardian', note: 'Mother replied' });
  assert.equal(artistRow('minor').contact_status, 'connected');
  const n = h.sqlite.prepare('SELECT COUNT(*) AS n FROM comm_log WHERE artist_id = ?').get(ids.minor) as { n: number };
  assert.equal(n.n, 2);
});

test('phase 2: no contestant may join after voting begins', async () => {
  const r = await adminPost(`/admin/e/cdo-2027/a/${ids.gg}/approve`, {}, CDO_ADMIN, TIMES.voting1);
  assert.ok(loc(r).includes('no contestants may join after voting begins'));
  assert.equal(artistRow('gg').status, 'submitted');
});

test('phase 2: public artist pages, Facebook preview tags and privacy', async () => {
  const slug = artistRow('minor').slug as string;
  const res = await h.request(`/cdo-2027/${slug}`, { now: TIMES.registration });
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.ok(body.includes('property="og:image" content="http://localhost:8787/og/cdo-2027/'));
  assert.ok(body.includes('property="og:title" content="Vote for Young Psalmist'));
  assert.ok(body.includes('Voting opens'));
  assert.ok(body.includes('facebook.com/sharer/sharer.php'));
  assert.ok(body.includes('fb-messenger://share'));
  assert.ok(body.includes('Copy link'));
  assert.ok(body.includes('Download Facebook poster'));
  assert.ok(!body.includes('Paolo Reyes'), 'legal name must not be public');
  assert.ok(!body.includes('09181234567') && !body.includes('Lorna'), 'guardian data must not be public');
  assert.equal((await h.request(`/media/photo/${ids.minor}`, {})).status, 200);
  assert.equal((await h.request(`/og/cdo-2027/${slug}.jpg`, {})).status, 200);
  const unapproved = await h.request(`/cdo-2027/${artistRow('gg').slug}`, {});
  assert.equal(unapproved.status, 404);
  const gallery = await (await h.request('/cdo-2027', { now: TIMES.registration })).text();
  assert.ok(gallery.includes('Young Psalmist') && !gallery.includes('Gideon Keys'));
});

test('phase 2: broken video → artist sends replacement → admin accepts', async () => {
  await adminPost(`/admin/e/cdo-2027/a/${ids.e}/video`, { video_status: 'broken', note: 'Video is private' }, CDO_ADMIN, TIMES.reviewWindow);
  assert.equal(artistRow('e').video_status, 'broken');
  const pub = await (await h.request(`/cdo-2027/${artistRow('e').slug}`, { now: TIMES.reviewWindow })).text();
  assert.ok(pub.includes('Video being updated'));
  const fd = new FormData();
  fd.append('mode', 'video');
  fd.append('videoUrl', 'https://www.youtube.com/watch?v=aaaaaaaaaaa');
  fd.append('copyrightConfirmed', 'on');
  const r = await h.request(`/api/s/${tokens.e}/update`, { method: 'POST', body: fd, now: TIMES.reviewWindow });
  assert.equal(r.status, 200, await r.clone().text());
  await adminPost(`/admin/e/cdo-2027/a/${ids.e}/pending-video`, { decision: 'accept' }, CDO_ADMIN, TIMES.reviewWindow);
  const row = h.sqlite.prepare('SELECT video_status, video_url, pending_video_url FROM artist_profiles WHERE artist_id = ?').get(ids.e) as Record<string, string | null>;
  assert.equal(row.video_status, 'ok');
  assert.equal(row.video_url, 'https://www.youtube.com/watch?v=aaaaaaaaaaa');
  assert.equal(row.pending_video_url, null);
});

// ---------- Voting ----------

async function verifiedVoter(email: string, now: string, jar: Record<string, string> = {}) {
  absorbCookies(await h.request('/api/events/cdo-2027/voter/me', { now, cookies: jar }), jar);
  const s = await h.request('/api/events/cdo-2027/voter/email-start', { method: 'POST', now, cookies: jar, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
  const sd = (await s.json()) as { devCode?: string; error?: string };
  assert.equal(s.status, 200, JSON.stringify(sd));
  const v = await h.request('/api/events/cdo-2027/voter/email-verify', { method: 'POST', now, cookies: jar, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, code: sd.devCode }) });
  assert.equal(v.status, 200);
  absorbCookies(v, jar);
  return jar;
}

async function vote(jar: Record<string, string>, key: string, now: string) {
  const res = await h.request('/api/events/cdo-2027/vote', { method: 'POST', now, cookies: jar, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: artistRow(key).slug }) });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

test('phase 3: voting is closed before Jan 11 6 PM', async () => {
  const r = await h.request('/api/events/cdo-2027/voter/email-start', { method: 'POST', now: TIMES.reviewWindow, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a@example.com' }) });
  assert.equal(r.status, 409);
});

test('phase 3: verified email voting, one vote per voter per Manila day', async () => {
  const jar = await verifiedVoter('Voter.One+x@gmail.com', TIMES.voting1);
  const first = await vote(jar, 'solo', TIMES.voting1);
  assert.equal(first.status, 200, JSON.stringify(first.data));
  const again = await vote(jar, 'minor', TIMES.voting1);
  assert.equal(again.status, 409);
  assert.equal(again.data.alreadyVoted, true);
  const tomorrow = await vote(jar, 'solo', TIMES.voting2);
  assert.equal(tomorrow.status, 200);
  // The same Gmail with different dots is the same voter.
  const jar2 = await verifiedVoter('voterone@gmail.com', TIMES.voting2);
  const dup = await vote(jar2, 'minor', TIMES.voting2);
  assert.equal(dup.status, 409);
  // Wrong code is rejected and limited.
  const bad = await h.request('/api/events/cdo-2027/voter/email-verify', { method: 'POST', now: TIMES.voting1, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'nobody@example.com', code: '000000' }) });
  assert.ok([410, 422].includes(bad.status));
  // Unverified votes are refused.
  const anon = await h.request('/api/events/cdo-2027/vote', { method: 'POST', now: TIMES.voting1, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: artistRow('solo').slug }) });
  assert.equal(anon.status, 401);
});

test('phase 3: suspicious votes are held for review (shared device)', async () => {
  const device = { ltm_dev: 'shared-device-cookie-1' };
  const a = await verifiedVoter('shared1@example.com', TIMES.voting1, { ...device });
  const b = await verifiedVoter('shared2@example.com', TIMES.voting1, { ...device });
  const c = await verifiedVoter('shared3@example.com', TIMES.voting1, { ...device });
  assert.equal((await vote(a, 'minor', TIMES.voting1)).status, 200);
  assert.equal((await vote(b, 'minor', TIMES.voting1)).status, 200);
  assert.equal((await vote(c, 'minor', TIMES.voting1)).status, 200);
  const held = h.sqlite.prepare("SELECT COUNT(*) AS n FROM votes WHERE status = 'pending_review'").get() as { n: number };
  assert.equal(held.n, 1);
  const page = await (await h.request('/admin/e/cdo-2027/votes', { admin: CDO_ADMIN, now: TIMES.voting1 })).text();
  assert.ok(page.includes('Many voters on one device'));
});

test('phase 3: build a realistic tally', async () => {
  // Final counted totals: solo 2 (+ earlier), minor 2 (+1 held), group 3, d 1, e 1, f 0
  const plan: [string, string][] = [['g1@example.com', 'group'], ['g2@example.com', 'group'], ['g3@example.com', 'group'], ['d1@example.com', 'd'], ['e1@example.com', 'e']];
  for (const [email, key] of plan) {
    const jar = await verifiedVoter(email, TIMES.voting3, { ltm_dev: `dev-${email}` });
    assert.equal((await vote(jar, key, TIMES.voting3)).status, 200);
  }
});

test('phase 3: voter addresses are not stored, and Facebook sign-in is refused while disabled', async () => {
  const p = setup({ RESEND_API_KEY: 'test-key', FACEBOOK_APP_ID: '123456', FACEBOOK_APP_SECRET: 'test-app-secret' });
  const stubbed = globalThis.fetch;
  let sent: { url: string; headers: Headers; body: string } | null = null as { url: string; headers: Headers; body: string } | null;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    sent = { url: String(input), headers: new Headers(init?.headers), body: String(init?.body) };
    return new Response(JSON.stringify({ id: 'email-1' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    const res = await p.request('/api/events/cdo-2027/voter/email-start', { method: 'POST', now: TIMES.voting1, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'private.voter@example.com' }) });
    assert.equal(res.status, 200);
    assert.ok(!('devCode' in ((await res.json()) as Record<string, unknown>)), 'a code that was emailed is never shown on screen');
  } finally {
    globalThis.fetch = stubbed;
  }
  assert.equal(sent?.url, 'https://api.resend.com/emails');
  assert.ok(sent?.headers.get('User-Agent'));
  assert.ok(sent?.body.includes('private.voter@example.com'));
  const row = p.sqlite.prepare("SELECT to_address, subject, status FROM notifications WHERE kind = 'vote_code'").get() as { to_address: string; subject: string | null; status: string };
  assert.equal(row.to_address, '*@example.com');
  assert.equal(row.subject, null);
  assert.equal(row.status, 'sent');

  // The event setting alone must stop Facebook sign-in, even with app credentials configured and a matching state cookie.
  assert.equal((await p.request('/auth/facebook/start?event=cdo-2027', { now: TIMES.voting1 })).status, 404);
  const cb = await p.request('/auth/facebook/callback?state=abc&code=xyz', { now: TIMES.voting1, cookies: { ltm_fbstate: 'abc|cdo-2027|/cdo-2027' } });
  assert.ok(loc(cb).includes('fb=cancelled'));
  assert.equal((p.sqlite.prepare('SELECT COUNT(*) AS n FROM voters').get() as { n: number }).n, 0);
});

test('phase 4: results cannot be locked during voting or with held votes', async () => {
  const during = await adminPost('/admin/e/cdo-2027/results', { op: 'lock' }, CDO_ADMIN, TIMES.voting3);
  assert.ok(loc(during).includes('after voting closes'));
  const held = await adminPost('/admin/e/cdo-2027/results', { op: 'lock' }, CDO_ADMIN, TIMES.afterVoting);
  assert.ok(loc(held).includes('must be reviewed first'));
  const pendingId = (h.sqlite.prepare("SELECT id FROM votes WHERE status = 'pending_review'").get() as { id: number }).id;
  await adminPost('/admin/e/cdo-2027/votes', { op: 'selected', decision: 'count', vote_id: String(pendingId) }, CDO_ADMIN, TIMES.afterVoting);
  const lock = await adminPost('/admin/e/cdo-2027/results', { op: 'lock' }, CDO_ADMIN, TIMES.afterVoting);
  assert.ok(loc(lock).includes('Results locked'));
  const late = await h.request('/api/events/cdo-2027/vote', { method: 'POST', now: TIMES.afterVoting, headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(late.status, 409);
});

test('phase 4: tie at the cut-off goes to the judging panel; judges pick 3; no duplicates; publish', async () => {
  const results = h.sqlite.prepare('SELECT artist_id, counted_votes, rank FROM results ORDER BY rank').all() as { artist_id: string; counted_votes: number; rank: number }[];
  const votes = Object.fromEntries(results.map((r) => [r.artist_id, r.counted_votes]));
  // minor: 3 counted, group: 3, solo: 2 → tie for first between minor and group → both clear (2 slots, 2 tied at top).
  assert.equal(votes[ids.minor], 3);
  assert.equal(votes[ids.group], 3);
  assert.equal(votes[ids.solo], 2);
  const page = await (await h.request('/admin/e/cdo-2027/results', { admin: CDO_ADMIN, now: TIMES.afterVoting })).text();
  assert.ok(page.includes('Public-vote finalist'));

  // Judges' picks (they cannot pick public finalists).
  const invalid = await adminPost('/admin/e/cdo-2027/judge', { pick_1: ids.minor, pick_2: ids.d, pick_3: ids.e }, JUDGE1, TIMES.afterVoting);
  assert.ok(loc(invalid).includes('Invalid selection'));
  await adminPost('/admin/e/cdo-2027/judge', { pick_1: ids.solo, pick_2: ids.d, pick_3: ids.e }, JUDGE1, TIMES.afterVoting);
  await adminPost('/admin/e/cdo-2027/judge', { pick_1: ids.d, pick_2: ids.solo, pick_3: ids.f }, JUDGE2, TIMES.afterVoting);
  assert.equal((h.sqlite.prepare('SELECT COUNT(*) AS n FROM judge_picks').get() as { n: number }).n, 6);

  // Duplicate selection is rejected.
  const dup = await adminPost('/admin/e/cdo-2027/results', { op: 'propose', judge_id: [ids.minor, ids.d, ids.e] }, CDO_ADMIN, TIMES.afterVoting);
  assert.ok(loc(dup).includes('twice'));
  const wrongCount = await adminPost('/admin/e/cdo-2027/results', { op: 'propose', judge_id: [ids.solo, ids.d] }, CDO_ADMIN, TIMES.afterVoting);
  assert.ok(loc(wrongCount).includes('Exactly 3'));
  const ok = await adminPost('/admin/e/cdo-2027/results', { op: 'propose', judge_id: [ids.solo, ids.d, ids.e] }, CDO_ADMIN, TIMES.afterVoting);
  assert.ok(loc(ok).includes('Finalists proposed'));
  // Publishing requires confirmation first.
  const early = await adminPost('/admin/e/cdo-2027/results', { op: 'publish' }, CDO_ADMIN, TIMES.afterVoting);
  assert.ok(loc(early).includes('must be confirmed'));
  assert.equal((await h.request('/cdo-2027/finalists', { now: TIMES.afterVoting })).status, 302);
  await adminPost('/admin/e/cdo-2027/results', { op: 'confirm' }, CDO_ADMIN, TIMES.afterVoting);
  const pub = await adminPost('/admin/e/cdo-2027/results', { op: 'publish' }, CDO_ADMIN, TIMES.afterVoting);
  assert.ok(loc(pub).includes('Finalists published'));
  const fin = h.sqlite.prepare('SELECT artist_id, source, position FROM finalists ORDER BY position').all() as { artist_id: string; source: string }[];
  assert.equal(fin.length, 5);
  assert.equal(new Set(fin.map((f) => f.artist_id)).size, 5);
  assert.deepEqual(fin.map((f) => f.source), ['public_vote', 'public_vote', 'judges', 'judges', 'judges']);
  const finalistsPage = await (await h.request('/cdo-2027/finalists', { now: TIMES.afterVoting })).text();
  for (const name of ['Young Psalmist', 'Living Water Band', 'Grace Notes', 'Daniel Sings', 'Esther Voice']) assert.ok(finalistsPage.includes(name), name);
  const kinds = (h.sqlite.prepare("SELECT kind FROM notifications WHERE kind LIKE 'finalist%'").all() as { kind: string }[]).length;
  assert.ok(kinds >= 1);
  // The database itself refuses a duplicate finalist row.
  assert.throws(() => h.sqlite.prepare("INSERT INTO finalists (event_id, artist_id, source, position, proposed_by, proposed_at) VALUES ('cdo-2027', ?, 'judges', 9, 'x', 'x')").run(ids.solo));
});

test('phase 4: tie straddling the cut-off requires a recorded judging-panel decision', async () => {
  // Separate scenario on a fresh database: three artists tied for the second public slot.
  const t = setup();
  const reg = async (name: string) => {
    const r = await t.request('/api/events/cdo-2027/register', { method: 'POST', body: regForm({ stageName: name, mobile: uniqueMobile() }), now: TIMES.registration, ip: freshIp() });
    const d = (await r.json()) as { regNumber: string };
    return (t.sqlite.prepare('SELECT id FROM artists WHERE reg_number = ?').get(d.regNumber) as { id: string }).id;
  };
  const list = [];
  for (const n of ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot']) list.push(await reg(n));
  for (const id of list) {
    const fd = new FormData();
    await t.request(`/admin/e/cdo-2027/a/${id}/approve`, { method: 'POST', body: fd, admin: CDO_ADMIN, now: TIMES.reviewWindow });
  }
  const counts = [5, 3, 3, 3, 1, 0];
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    for (let k = 0; k < counts[i]; k++) {
      n++;
      t.sqlite.prepare("INSERT INTO voters (id, event_id, method, identity_hash, created_at) VALUES (?, 'cdo-2027', 'email', ?, 'x')").run(`v${n}`, `h${n}`);
      t.sqlite.prepare("INSERT INTO votes (event_id, artist_id, voter_id, vote_day, status, created_at) VALUES ('cdo-2027', ?, ?, '2027-01-12', 'counted', 'x')").run(list[i], `v${n}`);
    }
  }
  const post = (fields: Record<string, string | string[]>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
    return t.request('/admin/e/cdo-2027/results', { method: 'POST', body: fd, admin: CDO_ADMIN, now: TIMES.afterVoting });
  };
  await post({ op: 'lock' });
  const page = await (await t.request('/admin/e/cdo-2027/results', { admin: CDO_ADMIN, now: TIMES.afterVoting })).text();
  assert.ok(page.includes('Tie at the public-vote cut-off'));
  const noNote = await post({ op: 'propose', tie_id: [list[1]], judge_id: [list[2], list[3], list[4]] });
  assert.ok(loc(noNote).includes('record how the judging panel'));
  const ok = await post({ op: 'propose', tie_id: [list[1]], judge_id: [list[2], list[3], list[4]], note: 'Panel voted 2-1' });
  assert.ok(loc(ok).includes('Finalists proposed'));
  const fin = t.sqlite.prepare('SELECT source FROM finalists ORDER BY position').all() as { source: string }[];
  assert.deepEqual(fin.map((f) => f.source), ['public_vote', 'public_tiebreak', 'judges', 'judges', 'judges']);
});

test('production: development sign-in, test clock, vote codes and Turnstile bypass are disabled', async () => {
  assert.equal(effectiveEnvironment(h.env, new URL('http://localhost:8787/')), 'development');
  assert.equal(effectiveEnvironment(h.env, new URL('http://192.168.1.20:8787/')), 'development');
  // A development configuration reached through a public host behaves as production (fails closed).
  assert.equal(effectiveEnvironment(h.env, new URL('https://vote.lightthemic.com/')), 'production');
  assert.equal(effectiveEnvironment(h.env, new URL('https://ltm-platform.example.workers.dev/')), 'production');
  assert.equal(effectiveEnvironment({ ...h.env, ENVIRONMENT: 'production' }, new URL('http://localhost:8787/')), 'production');
  assert.equal(effectiveEnvironment({ ...h.env, ENVIRONMENT: 'staging' }, new URL('http://localhost:8787/')), 'production');

  const prodEnv = { ...h.env, ENVIRONMENT: 'production' };
  const before = Date.now();
  const t = nowFor(new Request('https://vote.lightthemic.com/', { headers: { 'X-Dev-Now': TIMES.afterVoting, Cookie: `ltm_dev_now=${TIMES.afterVoting}` } }), prodEnv);
  assert.ok(t >= before && t <= Date.now(), 'test clock must be ignored in production');

  for (const [label, p] of [
    ['production config', setup({ ENVIRONMENT: 'production', DEV_ADMIN_EMAIL: SUPER })],
    ['dev config on public host', setup({ DEV_ADMIN_EMAIL: SUPER })],
  ] as const) {
    const base = label === 'production config' ? 'http://localhost:8787' : 'https://vote.lightthemic.com';
    // X-Dev-Admin header, dev cookie and DEV_ADMIN_EMAIL are all ignored; Cloudflare Access is required.
    assert.equal((await p.request('/admin/e/cdo-2027', { base, admin: SUPER })).status, 403, label);
    assert.equal((await p.request('/admin/e/cdo-2027', { base, cookies: { ltm_dev_admin: SUPER } })).status, 403, label);
    // The switcher does not exist.
    const sw = await p.request('/admin/dev', { base });
    assert.equal(sw.status, 403, label);
    assert.ok(!(await sw.text()).includes('Development switcher'), label);
    // Registration without a Turnstile secret is refused, and nothing is stored.
    const reg = await p.request('/api/events/cdo-2027/register', { method: 'POST', base, body: regForm(), ip: freshIp() });
    assert.notEqual(reg.status, 200, label);
    assert.equal((p.sqlite.prepare('SELECT COUNT(*) AS n FROM artists').get() as { n: number }).n, 0, label);
    // Even with a forced test clock inside the voting period, no vote code is ever returned to the browser.
    const start = await p.request('/api/events/cdo-2027/voter/email-start', { method: 'POST', base, now: TIMES.voting1, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'voter@example.com' }) });
    const sd = (await start.json()) as Record<string, unknown>;
    assert.ok(!('devCode' in sd), label);
    const otp = p.sqlite.prepare('SELECT COUNT(*) AS n FROM email_otps').get() as { n: number };
    assert.equal(otp.n, 0, label);
  }
});

test('production: the seeded event is draft, so registration and voting are closed', async () => {
  // Development mode skips Turnstile and allows the test clock, so only the draft status can refuse these requests.
  const p = setup({}, { devSeed: false });
  assert.equal((p.sqlite.prepare("SELECT status FROM events WHERE id = 'cdo-2027'").get() as { status: string }).status, 'draft');
  for (const now of [TIMES.registration, TIMES.voting1]) {
    for (const path of ['/cdo-2027', '/cdo-2027/register', '/api/events/cdo-2027/public']) {
      assert.equal((await p.request(path, { now })).status, 404, `${path} at ${now}`);
    }
  }
  const reg = await p.request('/api/events/cdo-2027/register', { method: 'POST', now: TIMES.registration, body: regForm(), ip: freshIp() });
  assert.equal(reg.status, 409);
  assert.equal((p.sqlite.prepare('SELECT COUNT(*) AS n FROM artists').get() as { n: number }).n, 0);
  const otp = await p.request('/api/events/cdo-2027/voter/email-start', { method: 'POST', now: TIMES.voting1, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'voter@example.com' }) });
  assert.equal(otp.status, 409);
  assert.equal((p.sqlite.prepare('SELECT COUNT(*) AS n FROM email_otps').get() as { n: number }).n, 0);
  assert.equal((await p.request('/privacy')).status, 200);
});

test('production: privacy and data deletion pages are public without sign-in or redirects, even in draft', async () => {
  const p = setup({ ENVIRONMENT: 'production' }, { devSeed: false });
  const base = 'https://vote.lightthemic.com';
  const headers = { 'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' };
  for (const path of ['/privacy', '/data-deletion', '/data-deletion/']) {
    const res = await p.request(path, { base, headers });
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('Location'), null, path);
    assert.ok((res.headers.get('Content-Type') || '').startsWith('text/html'), path);
    assert.ok(!(await res.text()).includes('noindex'), path);
  }
  const deletion = await (await p.request('/data-deletion', { base })).text();
  assert.ok(deletion.includes('Data deletion instructions') && deletion.includes('https://m.me/lightthemic') && deletion.includes('href="/privacy"'));
  const privacy = await (await p.request('/privacy', { base })).text();
  assert.ok(privacy.includes('href="/data-deletion"') && privacy.includes('id="facebook-data-deletion"'));
  assert.ok(privacy.includes('We use Resend, an email delivery service'));
  const robots = await (await p.request('/robots.txt', { base })).text();
  assert.ok(!robots.includes('/data-deletion') && !robots.includes('/privacy'));
});

test('admin: exports and audit log', async () => {
  const csv = await (await h.request('/admin/e/cdo-2027/export/artists.csv', { admin: CDO_ADMIN })).text();
  assert.ok(csv.includes('LTM-CDO-0001') && csv.includes('reg_number'));
  const optin = await h.request('/admin/e/cdo-2027/export/announcements.csv', { admin: CDO_ADMIN });
  assert.equal(optin.status, 200);
  assert.equal((await h.request('/admin/e/cdo-2027/export/artists.csv', { admin: JUDGE1 })).status, 403);
  const actions = (h.sqlite.prepare('SELECT DISTINCT action FROM audit_log').all() as { action: string }[]).map((x) => x.action);
  for (const a of ['artist.register', 'artist.approve', 'guardian.verify', 'artist.request_correction', 'results.lock', 'finalists.propose', 'finalists.confirm', 'finalists.publish', 'judge.picks', 'export', 'event.settings']) {
    assert.ok(actions.includes(a), a);
  }
  restore();
});
