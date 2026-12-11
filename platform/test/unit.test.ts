import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_CONFIG, newEventConfig, parseConfig, validateConfig, withDefaults } from '../src/lib/config.ts';
import { aggregateJudgePicks, determinePublicFinalists, rankTallies, validateSelection } from '../src/lib/finalists.ts';
import { esc, html, money, simpleText } from '../src/lib/html.ts';
import { personNameKey, registrationKeys, stageNameKey } from '../src/lib/db.ts';
import type { Env } from '../src/types.ts';
import { formatRegNumber, slugify, uniqueSlugFrom } from '../src/lib/ids.ts';
import { parseVideoUrl } from '../src/lib/links.ts';
import { introMessage, renderMessage, type MessageContext } from '../src/lib/messages.ts';
import { ageOn, inputFromFields, normalizeMobile, validateRegistration } from '../src/lib/registration.ts';
import { canApprove, canArtistCorrect, formatLocal, fromLocalInput, isTimeZone, localDay, localHour, nextLocalMidnight, offsetLabel, phaseAt, toLocalInput } from '../src/lib/time.ts';
import { normalizeEmail } from '../src/routes/vote.ts';

// The real CDO 2027 settings, read from the file that created the event. The platform's defaults hold no city's details.
const SEED = readFileSync(join(import.meta.dirname, '..', 'scripts', 'seed-cdo-2027.sql'), 'utf8');
const C = parseConfig(/'(\{.*\})'/.exec(SEED)![1]);
const at = (s: string) => Date.parse(s);

test('schedule: CDO 2027 phases switch at the exact configured Philippine times', () => {
  assert.equal(phaseAt('active', C, at('2026-12-20T00:00:00Z')), 'registration');
  // Registration closes Jan 11 12:00 noon PHT = 04:00Z
  assert.equal(phaseAt('active', C, at('2027-01-11T03:59:59Z')), 'registration');
  assert.equal(phaseAt('active', C, at('2027-01-11T04:00:00Z')), 'review');
  // Voting opens Jan 11 6 PM PHT = 10:00Z
  assert.equal(phaseAt('active', C, at('2027-01-11T09:59:59Z')), 'review');
  assert.equal(phaseAt('active', C, at('2027-01-11T10:00:00Z')), 'voting');
  // Voting closes Jan 22 6 PM PHT = 10:00Z
  assert.equal(phaseAt('active', C, at('2027-01-22T09:59:59Z')), 'voting');
  assert.equal(phaseAt('active', C, at('2027-01-22T10:00:00Z')), 'closed');
  assert.equal(phaseAt('draft', C, at('2026-12-20T00:00:00Z')), 'draft');
  const upcoming = withDefaults({ ...C, registration_opens: '2026-12-15T00:00:00Z' });
  assert.equal(phaseAt('active', upcoming, at('2026-12-14T00:00:00Z')), 'upcoming');
});

test('schedule: corrections close Jan 11 4 PM; nobody joins after voting begins', () => {
  assert.equal(canArtistCorrect('active', C, at('2027-01-11T07:59:00Z')), true);
  assert.equal(canArtistCorrect('active', C, at('2027-01-11T08:00:00Z')), false);
  assert.equal(canApprove(C, at('2027-01-11T09:59:00Z')), true);
  assert.equal(canApprove(C, at('2027-01-11T10:00:00Z')), false);
  assert.equal(canApprove(withDefaults({ ...C, late_approval_joins_voting: true }), at('2027-01-15T00:00:00Z')), true);
});

test('time: Manila calendar day, midnight reset and formatting', () => {
  assert.equal(localDay(at('2027-01-11T15:59:59Z'), 480), '2027-01-11');
  assert.equal(localDay(at('2027-01-11T16:00:00Z'), 480), '2027-01-12');
  assert.equal(new Date(nextLocalMidnight(at('2027-01-12T02:00:00Z'), 480)).toISOString(), '2027-01-12T16:00:00.000Z');
  assert.equal(formatLocal('2027-01-11T04:00:00.000Z', 480, 'PHT'), 'Monday, January 11, 2027, 12 noon PHT');
  assert.equal(formatLocal('2027-01-29T10:00:00.000Z', 480, 'PHT'), 'Friday, January 29, 2027, 6:00 PM PHT');
  assert.equal(toLocalInput('2027-01-22T10:00:00.000Z', 480), '2027-01-22T18:00');
  assert.equal(fromLocalInput('2027-01-22T18:00', 480), '2027-01-22T10:00:00.000Z');
});

test('time: the Manila time zone name gives exactly the same results as the fixed UTC+8 offset', () => {
  for (const t of ['2027-01-11T04:00:00.000Z', '2027-01-11T15:59:59.000Z', '2027-01-11T16:00:00.000Z', '2027-07-01T00:00:00.000Z', '2027-12-31T16:00:00.000Z']) {
    assert.equal(formatLocal(t, 'Asia/Manila', 'PHT'), formatLocal(t, 480, 'PHT'));
    assert.equal(localDay(at(t), 'Asia/Manila'), localDay(at(t), 480));
    assert.equal(nextLocalMidnight(at(t), 'Asia/Manila'), nextLocalMidnight(at(t), 480));
    assert.equal(toLocalInput(t, 'Asia/Manila'), toLocalInput(t, 480));
    assert.equal(fromLocalInput(toLocalInput(t, 'Asia/Manila'), 'Asia/Manila'), fromLocalInput(toLocalInput(t, 480), 480));
  }
});

test('time: zones with daylight saving time, half-hour offsets and a date ahead of UTC', () => {
  const NY = 'America/New_York';
  // New York is UTC-4 until Nov 5, 2028 at 2 AM, then UTC-5.
  assert.equal(formatLocal('2028-10-28T16:00:00.000Z', NY, 'Eastern Time'), 'Saturday, October 28, 2028, 12 noon Eastern Time');
  assert.equal(formatLocal('2028-11-10T23:00:00.000Z', NY, 'Eastern Time'), 'Friday, November 10, 2028, 6:00 PM Eastern Time');
  assert.equal(fromLocalInput('2028-10-28T12:00', NY), '2028-10-28T16:00:00.000Z');
  assert.equal(fromLocalInput('2028-11-10T18:00', NY), '2028-11-10T23:00:00.000Z');
  assert.equal(toLocalInput('2028-11-10T23:00:00.000Z', NY), '2028-11-10T18:00');
  // The clock-change day is 25 hours long, and the spring one 23 hours.
  const midnight = (s: string) => new Date(nextLocalMidnight(at(s), NY)).toISOString();
  assert.equal(midnight('2028-11-04T12:00:00Z'), '2028-11-05T04:00:00.000Z');
  assert.equal(midnight('2028-11-05T12:00:00Z'), '2028-11-06T05:00:00.000Z');
  assert.equal(midnight('2028-03-11T12:00:00Z'), '2028-03-12T05:00:00.000Z');
  assert.equal(midnight('2028-03-12T12:00:00Z'), '2028-03-13T04:00:00.000Z');
  assert.equal(localDay(at('2028-11-06T04:30:00Z'), NY), '2028-11-05');
  // Every local hour around both changes survives a round trip through the settings form (except the hour that does not exist).
  for (const t of ['2028-03-12T01:30', '2028-03-12T03:30', '2028-11-05T00:30', '2028-11-05T02:30']) assert.equal(toLocalInput(fromLocalInput(t, NY), NY), t);
  assert.equal(fromLocalInput('2028-08-26T17:00', 'Africa/Nairobi'), '2028-08-26T14:00:00.000Z');
  assert.equal(fromLocalInput('2028-08-26T17:00', 'Asia/Kolkata'), '2028-08-26T11:30:00.000Z');
  assert.equal(localDay(at('2028-01-01T11:30:00Z'), 'Pacific/Auckland'), '2028-01-02');
  assert.equal(localHour(at('2028-08-26T05:00:00Z'), 'Africa/Nairobi'), 8);
  assert.deepEqual(['Asia/Manila', 'Asia/Kolkata', NY].map((z) => offsetLabel(at('2028-08-26T00:00:00Z'), z)), ['UTC+8', 'UTC+5:30', 'UTC-4']);
  assert.ok(isTimeZone(NY) && isTimeZone('UTC') && isTimeZone('America/Argentina/Buenos_Aires'));
  for (const bad of ['', 'PHT', 'Asia/Nowhere', '+08:00', 'Asia/Manila; DROP']) assert.equal(isTimeZone(bad), false, bad);
});

test('money: each currency is shown unambiguously', () => {
  assert.equal(money(25000, 'PHP'), '₱25,000');
  assert.equal(money(5000, 'USD'), 'US$5,000');
  assert.equal(money(100000, 'KES'), 'KES 100,000');
});

test('config: the defaults contain no dates, prizes, ages, rules or place of any event', () => {
  for (const c of [withDefaults({}), newEventConfig(null), newEventConfig(C)]) {
    for (const k of ['registration_closes', 'correction_closes', 'voting_opens', 'voting_closes', 'timezone_label', 'age_reference_date', 'rules', 'eligibility_note', 'currency', 'recruitment_url'] as const) assert.equal(c[k], '', k);
    for (const k of ['min_age', 'max_age', 'group_max_members', 'video_max_minutes', 'public_finalists', 'judge_finalists'] as const) assert.equal(c[k], 0, k);
    assert.equal(c.registration_opens, null);
    assert.doesNotMatch(JSON.stringify(c), /CDO|Cagayan|2027|PHT|PHP|₱|Philippine/);
    // Missing dates always mean closed.
    for (const now of ['2026-12-20T00:00:00Z', '2027-01-15T00:00:00Z']) assert.equal(phaseAt('active', c, at(now)), 'closed');
  }
});

test('rules text: headings and lists are formatted, and everything is escaped', () => {
  assert.equal(simpleText('# Who\r\n- One\r\n- <b>Two</b>\r\n\r\nEnd').s, '<h2>Who</h2><ul><li>One</li><li>&lt;b&gt;Two&lt;/b&gt;</li></ul><p>End</p>');
});

test('config: the stored CDO 2027 settings match its confirmed rules and validate', () => {
  assert.equal(C.voting_closes, '2027-01-22T10:00:00.000Z');
  assert.equal(C.group_max_members, 10);
  assert.equal(C.video_max_minutes, 5);
  assert.equal(C.late_approval_joins_voting, false);
  assert.equal(C.sms_fallback_enabled, false);
  assert.equal(C.tie_break, 'judges');
  assert.deepEqual(validateConfig(C), []);
  assert.ok(validateConfig({ ...C, voting_opens: '2027-01-30T00:00:00Z' }).length > 0);
  assert.ok(validateConfig({ ...DEFAULT_CONFIG, facebook_page_url: 'https://evil.example.com/' }).length > 0);
  assert.deepEqual(validateConfig({ ...DEFAULT_CONFIG, facebook_page_url: 'https://www.facebook.com/lightthemic', messenger_url: 'https://m.me/lightthemic' }), []);
});

test('links: YouTube formats', () => {
  for (const u of ['https://youtu.be/dQw4w9WgXcQ', 'youtube.com/watch?v=dQw4w9WgXcQ&t=5', 'https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://youtube.com/live/dQw4w9WgXcQ?si=x']) {
    const p = parseVideoUrl(u);
    assert.ok(!('error' in p), u);
    if (!('error' in p)) {
      assert.equal(p.platform, 'youtube');
      assert.equal(p.id, 'dQw4w9WgXcQ');
      assert.equal(p.canonical, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    }
  }
  assert.ok('error' in parseVideoUrl('https://www.youtube.com/channel/UC123'));
  assert.ok('error' in parseVideoUrl('https://youtu.be/short'));
});

test('links: Facebook formats', () => {
  const cases: [string, string][] = [
    ['https://www.facebook.com/watch/?v=1234567890123', 'https://www.facebook.com/watch/?v=1234567890123'],
    ['https://m.facebook.com/watch?v=1234567890123', 'https://www.facebook.com/watch/?v=1234567890123'],
    ['https://www.facebook.com/reel/987654321012', 'https://www.facebook.com/reel/987654321012'],
    ['https://www.facebook.com/lightthemic/videos/1234567890123/', 'https://www.facebook.com/lightthemic/videos/1234567890123/'],
    ['https://www.facebook.com/lightthemic/videos/my-song/1234567890123', 'https://www.facebook.com/lightthemic/videos/1234567890123/'],
    ['https://fb.watch/abCD12xyZ/', 'https://fb.watch/abCD12xyZ/'],
    ['https://www.facebook.com/share/v/1AbCdEfGh/', 'https://www.facebook.com/share/v/1AbCdEfGh/'],
    ['https://www.facebook.com/share/r/1AbCdEfGh/', 'https://www.facebook.com/share/r/1AbCdEfGh/'],
  ];
  for (const [u, canonical] of cases) {
    const p = parseVideoUrl(u);
    assert.ok(!('error' in p), u);
    if (!('error' in p)) {
      assert.equal(p.platform, 'facebook');
      assert.equal(p.canonical, canonical);
      assert.ok(p.embedUrl.startsWith('https://www.facebook.com/plugins/video.php?href='));
    }
  }
  assert.ok('error' in parseVideoUrl('https://www.facebook.com/lightthemic'));
  assert.ok('error' in parseVideoUrl('https://vimeo.com/123'));
  assert.ok('error' in parseVideoUrl(''));
});

test('eligibility: age on Jan 29, 2027 (16–35 inclusive)', () => {
  assert.equal(ageOn('2011-01-29', '2027-01-29'), 16);
  assert.equal(ageOn('2011-01-30', '2027-01-29'), 15);
  assert.equal(ageOn('1991-01-29', '2027-01-29'), 36);
  assert.equal(ageOn('1991-01-30', '2027-01-29'), 35);
  assert.equal(ageOn('2001-02-30', '2027-01-29'), null);
  assert.equal(normalizeMobile('0917 123 4567', 'Philippines'), '+639171234567');
  assert.equal(normalizeMobile('+63 917-123-4567', 'Philippines'), '+639171234567');
  assert.equal(normalizeMobile('abc', 'Philippines'), null);
  // Elsewhere a local number is kept as typed: it must never become a Philippine number.
  assert.equal(normalizeMobile('0917 123 4567', 'Myanmar'), '09171234567');
  assert.equal(normalizeMobile('+254 712 345 678', 'Kenya'), '+254712345678');
});

function input(o: Record<string, string>, members: unknown[] = []) {
  const base: Record<string, string> = {
    stageName: 'Grace Notes', category: 'Vocal Solo', isGroup: '0', contactName: 'Maria Santos', dob: '2000-01-01',
    city: 'Cagayan de Oro', country: 'Philippines', mobile: '09171234567', email: '', facebookContact: 'Maria Santos',
    church: '', bio: 'I lead worship in our youth ministry every week.', videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
    rulesAccepted: 'on', copyrightConfirmed: 'on', publishConsent: 'on',
  };
  const all = { ...base, ...o };
  return inputFromFields((k) => all[k] ?? '', JSON.stringify(members));
}

test('registration: valid adult solo; email optional when mobile given', () => {
  const r = validateRegistration(input({}), C);
  assert.deepEqual(r.errors, {});
  assert.equal(r.data?.age, 27);
  assert.equal(r.data?.email, null);
  assert.equal(r.data?.guardianRequired, false);
});

test('registration: requires mobile or email, Facebook contact, consents', () => {
  const r = validateRegistration(input({ mobile: '', email: '', facebookContact: '', copyrightConfirmed: '', publishConsent: '' }), C);
  assert.ok(r.errors.mobile);
  assert.ok(r.errors.facebookContact);
  assert.ok(r.errors.copyrightConfirmed);
  assert.ok(r.errors.publishConsent);
  const ok = validateRegistration(input({ mobile: '', email: 'maria@example.com' }), C);
  assert.deepEqual(ok.errors, {});
});

test('registration: ages outside 16–35 are rejected', () => {
  assert.ok(validateRegistration(input({ dob: '1980-01-01' }), C).errors.dob);
  assert.ok(validateRegistration(input({ dob: '2012-01-01' }), C).errors.dob);
});

test('registration: under-18 needs guardian details and consent', () => {
  const r = validateRegistration(input({ dob: '2010-03-01' }), C);
  assert.ok(r.errors.guardianName && r.errors.guardianMobile && r.errors.guardianConsent);
  const ok = validateRegistration(input({ dob: '2010-03-01', guardianName: 'Ana Santos', guardianRelationship: 'Mother', guardianMobile: '09181234567', guardianConsent: 'on' }), C);
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.data?.guardianRequired, true);
  assert.equal(ok.data?.guardians[0].name, 'Ana Santos');
});

test('registration: groups up to 10 performers, all eligible, minor members need guardians', () => {
  const nine = Array.from({ length: 9 }, (_, i) => ({ name: `Member ${i}`, dob: '1999-01-01' }));
  assert.deepEqual(validateRegistration(input({ isGroup: '1', category: 'Group / Band' }, nine), C).errors, {});
  const ten = [...nine, { name: 'Extra', dob: '1999-01-01' }];
  assert.ok(validateRegistration(input({ isGroup: '1', category: 'Group / Band' }, ten), C).errors.members);
  assert.ok(validateRegistration(input({ isGroup: '1' }, []), C).errors.members);
  const tooOld = validateRegistration(input({ isGroup: '1' }, [{ name: 'Old', dob: '1970-01-01' }]), C);
  assert.ok(tooOld.errors.member_0);
  const minor = validateRegistration(input({ isGroup: '1', guardianConsent: 'on' }, [{ name: 'Kid', dob: '2010-06-01' }]), C);
  assert.ok(minor.errors.member_0);
  const minorOk = validateRegistration(input({ isGroup: '1', guardianConsent: 'on' }, [{ name: 'Kid', dob: '2010-06-01', guardianName: 'Pedro Cruz', guardianRelationship: 'Father', guardianMobile: '09191234567' }]), C);
  assert.deepEqual(minorOk.errors, {});
  assert.equal(minorOk.data?.guardianRequired, true);
});

test('ids: registration numbers and slugs', () => {
  assert.equal(formatRegNumber('LTM-CDO', 24), 'LTM-CDO-0024');
  assert.equal(formatRegNumber('LTM-CDO', 12345), 'LTM-CDO-12345');
  assert.equal(slugify('Grace & Truth Band!'), 'grace-and-truth-band');
  assert.equal(slugify('Niño Señor'), 'nino-senor');
  assert.equal(slugify('Register'), 'register-artist');
  assert.equal(uniqueSlugFrom('grace', new Set(['grace', 'grace-2'])), 'grace-3');
});

test('finalists: top 2 public, ties at the cut-off go to the judging panel', () => {
  const r = rankTallies([
    { artistId: 'a', votes: 50 }, { artistId: 'b', votes: 40 }, { artistId: 'c', votes: 40 }, { artistId: 'd', votes: 10 },
  ]);
  assert.deepEqual(r.map((x) => x.rank), [1, 2, 2, 4]);
  const p = determinePublicFinalists(r, 2);
  assert.deepEqual(p.clear, ['a']);
  assert.deepEqual(p.tied.sort(), ['b', 'c']);
  assert.equal(p.tiedSlots, 1);
  const clear = determinePublicFinalists(rankTallies([{ artistId: 'a', votes: 5 }, { artistId: 'b', votes: 4 }, { artistId: 'c', votes: 3 }]), 2);
  assert.deepEqual(clear, { clear: ['a', 'b'], tied: [], tiedSlots: 0 });
  const topTie = determinePublicFinalists(rankTallies([{ artistId: 'a', votes: 5 }, { artistId: 'b', votes: 5 }, { artistId: 'c', votes: 5 }]), 2);
  assert.equal(topTie.clear.length, 0);
  assert.equal(topTie.tiedSlots, 2);
});

test('finalists: judge Borda aggregation and duplicate prevention', () => {
  const agg = aggregateJudgePicks(
    [
      { judge: 'j1', artistId: 'x', rank: 1 }, { judge: 'j1', artistId: 'y', rank: 2 }, { judge: 'j1', artistId: 'z', rank: 3 },
      { judge: 'j2', artistId: 'y', rank: 1 }, { judge: 'j2', artistId: 'x', rank: 2 }, { judge: 'j2', artistId: 'w', rank: 3 },
    ],
    3,
  );
  assert.deepEqual(agg.map((a) => [a.artistId, a.points]), [['x', 5], ['y', 5], ['w', 1], ['z', 1]]);
  const eligible = new Set(['a', 'b', 'x', 'y', 'z']);
  assert.deepEqual(validateSelection({ publicIds: ['a', 'b'], judgeIds: ['x', 'y', 'z'], publicSlots: 2, judgeSlots: 3, eligibleIds: eligible }), []);
  assert.ok(validateSelection({ publicIds: ['a', 'b'], judgeIds: ['a', 'y', 'z'], publicSlots: 2, judgeSlots: 3, eligibleIds: eligible }).some((e) => e.includes('twice')));
  assert.ok(validateSelection({ publicIds: ['a', 'b'], judgeIds: ['x', 'y'], publicSlots: 2, judgeSlots: 3, eligibleIds: eligible }).length);
  assert.ok(validateSelection({ publicIds: ['a', 'b'], judgeIds: ['x', 'y', 'q'], publicSlots: 2, judgeSlots: 3, eligibleIds: eligible }).length);
});

test('voters: email normalisation prevents alias double-voting', () => {
  assert.equal(normalizeEmail('Juan.Dela.Cruz+vote@Gmail.com'), 'juandelacruz@gmail.com');
  assert.equal(normalizeEmail('juandelacruz@googlemail.com'), 'juandelacruz@gmail.com');
  assert.equal(normalizeEmail('maria+x@yahoo.com'), 'maria@yahoo.com');
  assert.equal(normalizeEmail('not-an-email'), null);
});

test('duplicate keys: names normalised; groups never claim person keys; shared contacts differ by name', async () => {
  assert.equal(stageNameKey('  Grace   NOTES! '), stageNameKey('grace notes'));
  assert.notEqual(stageNameKey('Grace Notes'), stageNameKey('Grace Notes Trio'));
  assert.notEqual(stageNameKey('🙏'), stageNameKey('✝'));
  assert.equal(personNameKey(' María  SANTOS '), personNameKey('maria santos'));
  const env = { HASH_SALT: 'unit-salt' } as unknown as Env;
  const base = { stageName: 'Joel Sings', contactName: 'Joel Bautista', dob: '2005-07-07', mobile: '+639178889999', email: 'family@example.com' };
  const solo = await registrationKeys(env, { ...base, isGroup: false });
  assert.deepEqual(solo.map((k) => k.kind), ['stageName', 'person', 'person']);
  assert.ok(solo.every((k) => !k.key.includes('9178889999') && !k.key.includes('family@')), 'contact details are not stored in clear');
  const group = await registrationKeys(env, { ...base, stageName: 'Joel Band', isGroup: true });
  assert.deepEqual(group.map((k) => k.kind), ['stageName']);
  const twin = await registrationKeys(env, { ...base, stageName: 'Joan Sings', contactName: 'Joan Bautista', isGroup: false });
  const soloPersonKeys = new Set(solo.filter((k) => k.kind === 'person').map((k) => k.key));
  assert.ok(twin.filter((k) => k.kind === 'person').every((k) => !soloPersonKeys.has(k.key)), 'twins sharing a phone are different people');
  const sameAgain = await registrationKeys(env, { ...base, contactName: 'JOEL  bautista', stageName: 'New Name', email: 'FAMILY@example.com', isGroup: false });
  assert.ok(sameAgain.filter((k) => k.kind === 'person').some((k) => soloPersonKeys.has(k.key)), 'same person is detected');
});

test('html: interpolation is escaped', () => {
  assert.equal(esc('<script>"x"</script>'), '&lt;script&gt;&quot;x&quot;&lt;/script&gt;');
  assert.equal(html`<p>${'<b>'}</p>`.s, '<p>&lt;b&gt;</p>');
});

test('messages: templates include registration number, links and guardian wording', () => {
  const ctx: MessageContext = {
    eventName: 'Light The Mic CDO 2027', eventDateLine: 'Friday, January 29, 2027, 6:00 PM PHT', venue: 'MOGCHS', regNumber: 'LTM-CDO-0024',
    stageName: 'Grace Notes', firstName: 'Maria', statusUrl: 'https://vote.lightthemic.com/s/abc', voteUrl: 'https://vote.lightthemic.com/cdo-2027/grace-notes',
    votingOpensLine: 'Jan 11', votingClosesLine: 'Jan 22', correctionDeadlineLine: 'Jan 11 4 PM', message: 'Please use a clearer photo.',
    guardianName: 'Ana', minorName: 'Maria', messengerUrl: 'https://m.me/lightthemic', facebookPageUrl: '', finalistCount: 5,
  };
  for (const kind of ['received', 'approved', 'rejected', 'correction', 'video_unavailable', 'finalist', 'guardian_verify'] as const) {
    for (const aud of ['artist', 'guardian'] as const) {
      const m = renderMessage(kind, aud, ctx);
      assert.ok(m.subject.length > 5 && m.body.length > 40, `${kind}/${aud}`);
    }
  }
  assert.ok(renderMessage('approved', 'artist', ctx).body.includes(ctx.voteUrl));
  assert.ok(renderMessage('correction', 'artist', ctx).body.includes('clearer photo'));
  assert.ok(renderMessage('correction', 'guardian', ctx).body.includes("Maria's"));
  assert.ok(renderMessage('received', 'artist', ctx).body.includes('LTM-CDO-0024'));
  assert.ok(renderMessage('finalist', 'artist', ctx).body.includes('one of the five finalists'));
  assert.ok(renderMessage('finalist', 'artist', { ...ctx, finalistCount: 8 }).body.includes('one of the eight finalists'));
  assert.ok(introMessage('Light The Mic CDO 2027', 'LTM-CDO-0024', 'Grace Notes').includes('LTM-CDO-0024'));
});
