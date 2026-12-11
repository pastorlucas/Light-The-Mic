// The registration form's real browser script (public/static/js/common.js) against the real Worker, with a stand-in
// for Cloudflare Turnstile that behaves like the real one: every token is accepted exactly once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { freshIp, loc, quiet, regForm, setup, stubNetwork, TIMES, type Harness } from './harness.ts';

stubNetwork();
const restore = quiet();
const SCRIPT = readFileSync(join(import.meta.dirname, '..', 'public', 'static', 'js', 'common.js'), 'utf8');

const valid = new Set<string>();
const verified: string[] = [];
const emails: { to: string[]; subject: string }[] = [];
let issued = 0;
const issue = () => {
  const t = `token-${++issued}`;
  valid.add(t);
  return t;
};

const network = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes('/turnstile/v0/siteverify')) {
    const token = String((init?.body as FormData).get('response'));
    verified.push(token);
    return Response.json({ success: valid.delete(token) });
  }
  if (url === 'https://api.resend.com/emails') {
    emails.push(JSON.parse(String(init?.body)));
    return Response.json({ id: `email-${emails.length}` });
  }
  return network(input, init);
}) as typeof fetch;

const protectedSetup = () => setup({ TURNSTILE_SECRET: 'test-secret', TURNSTILE_SITE_KEY: 'test-site-key', RESEND_API_KEY: 'test-key' });
const artists = (h: Harness) => (h.sqlite.prepare('SELECT COUNT(*) AS n FROM artists').get() as { n: number }).n;

/** The registration page as the script sees it. `fields` is what the applicant typed. */
function openForm(h: Harness, fields: Record<string, string>, eventId = 'cdo-2027') {
  const token = { value: issue() };
  const status = { dataset: {} as Record<string, string>, textContent: '', focus() {} };
  const button = { dataset: {} as Record<string, string>, disabled: false, textContent: 'Submit my registration' };
  const counts = { resets: 0, sent: 0 };
  const control = { offline: false };
  let ready = () => {};
  let onSubmit: (ev: unknown) => Promise<void> = async () => {};
  const form = {
    id: 'register-form',
    action: `/api/events/${eventId}/register`,
    dataset: {},
    checkValidity: () => true,
    reportValidity: () => true,
    querySelectorAll: () => [],
    querySelector: (s: string) =>
      s === '[name="cf-turnstile-response"]' ? token : s === '.cf-turnstile' ? {} : s === '[data-form-status]' ? status : s === '[data-submit]' ? button : null,
    addEventListener: (_type: string, fn: typeof onSubmit) => { onSubmit = fn; },
  };
  const page: Record<string, unknown> = {
    location: { href: '' },
    navigator: {},
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    setTimeout,
    document: {
      addEventListener: (type: string, fn: () => void) => { if (type === 'DOMContentLoaded') ready = fn; },
      querySelectorAll: (s: string) => (s === 'form[data-ajax-form]' ? [form] : []),
      createElement: () => ({ dataset: {} }),
    },
    // A browser builds FormData from the form; here it comes from the typed fields and the widget's hidden input.
    FormData: function () {
      const fd = regForm(fields);
      fd.append('cf-turnstile-response', token.value);
      return fd;
    },
    fetch: async (url: string, init: { body: FormData }) => {
      counts.sent++;
      if (control.offline) throw new TypeError('Failed to fetch');
      return h.request(url, { method: 'POST', body: init.body, now: TIMES.registration, ip: freshIp() });
    },
    // Like the real widget: the old token disappears at once and a new one arrives a moment later.
    turnstile: {
      reset() {
        counts.resets++;
        token.value = '';
        setTimeout(() => { token.value = issue(); }, 30);
      },
    },
  };
  page.window = page;
  runInNewContext(SCRIPT, page);
  ready();
  return { fields, token, status, button, counts, control, href: () => (page.location as { href: string }).href, submit: () => onSubmit({ preventDefault() {}, currentTarget: form }) };
}

const MINOR = {
  stageName: 'Young Voice', contactName: 'Jamie Sample', dob: '2010-06-01',
  guardianName: 'Morgan Sample', guardianRelationship: 'Parent', guardianMobile: '09181234567',
};

test('server: a security check token works once, even when the form itself is refused', async () => {
  const h = protectedSetup();
  const token = issue();
  const send = (o: Record<string, string>) => h.request('/api/events/cdo-2027/register', { method: 'POST', body: regForm({ ...MINOR, 'cf-turnstile-response': token, ...o }), now: TIMES.registration, ip: freshIp() });
  assert.equal((await send({})).status, 422);
  const reused = await send({ guardianConsent: 'on' });
  assert.equal(reused.status, 400);
  assert.ok(((await reused.json()) as { error: string }).error.includes('security check'));
  for (const bad of ['', 'invented']) assert.equal((await send({ guardianConsent: 'on', 'cf-turnstile-response': bad })).status, 400);
  assert.equal(artists(h), 0);
});

test('form: after missing guardian consent, the applicant ticks the box and resubmits successfully', async () => {
  const h = protectedSetup();
  const f = openForm(h, { ...MINOR });
  const first = f.token.value;
  await f.submit();
  assert.equal(f.status.dataset.state, 'error');
  assert.equal(f.status.textContent, 'Please check the highlighted fields.');
  assert.equal(f.counts.resets, 1, 'the security check is renewed');
  assert.equal(f.button.disabled, false);
  assert.equal(f.href(), '', 'the page is not reloaded, so nothing typed is lost');
  assert.equal(artists(h), 0);

  f.fields.guardianConsent = 'on';
  await f.submit(); // immediately: the script must wait for the new token instead of sending the used one
  assert.ok(f.href().includes('/s/'), f.status.textContent);
  assert.equal(artists(h), 1);
  assert.equal(verified.filter((t) => t === first).length, 1, 'the used token is never sent again');
});

test('form: going back after a successful registration, the same page can register another artist', async () => {
  const h = protectedSetup();
  const f = openForm(h, { stageName: 'First Artist', contactName: 'First Person', mobile: '0917 555 0003' });
  await f.submit();
  assert.ok(f.href().includes('/s/'));
  Object.assign(f.fields, { stageName: 'Second Artist', contactName: 'Second Person', mobile: '0917 555 0004' });
  await f.submit();
  assert.equal(f.status.dataset.state, '', f.status.textContent);
  assert.equal(artists(h), 2);
});

test('form: several mistakes in a row, a duplicate name and a lost connection can all be corrected', async () => {
  const h = protectedSetup();
  const other = openForm(h, { stageName: 'Taken Name', contactName: 'Other Person', mobile: '0917 555 0001' });
  await other.submit();
  assert.ok(other.href().includes('/s/'));

  const f = openForm(h, { stageName: 'Taken Name', contactName: 'New Person', mobile: '0917 555 0002', videoUrl: 'https://vimeo.com/1' });
  await f.submit();
  assert.equal(f.status.textContent, 'Please check the highlighted fields.');
  f.fields.videoUrl = 'https://youtu.be/dQw4w9WgXcQ';
  await f.submit();
  assert.ok(f.status.textContent.includes('already registered'), f.status.textContent);
  f.fields.stageName = 'Free Name';
  f.control.offline = true;
  await f.submit();
  assert.ok(f.status.textContent.includes('Network problem'));
  f.control.offline = false;
  await f.submit();
  assert.ok(f.href().includes('/s/'), f.status.textContent);
  assert.equal(f.counts.resets, 4, 'renewed after every attempt');
  assert.equal(artists(h), 2);
});

test('form: a double tap sends the form only once', async () => {
  const h = protectedSetup();
  const f = openForm(h, { stageName: 'Double Tap' });
  await Promise.all([f.submit(), f.submit()]);
  assert.equal(f.counts.sent, 1);
  assert.equal(artists(h), 1);
});

test('approval: the approval email is sent to the artist and recorded', async () => {
  const h = protectedSetup();
  const f = openForm(h, { stageName: 'Email Check', email: 'artist@example.com' });
  await f.submit();
  const id = (h.sqlite.prepare('SELECT id FROM artists').get() as { id: string }).id;
  const res = await h.request(`/admin/e/cdo-2027/a/${id}/approve`, { method: 'POST', body: new FormData(), admin: 'admin@example.org', now: TIMES.registration });
  assert.ok(loc(res).includes('approved=1'), loc(res));
  const rows = h.sqlite.prepare("SELECT status, to_address, provider_id IS NOT NULL AS accepted FROM notifications WHERE kind = 'approved'").all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ status: 'sent', to_address: 'artist@example.com', accepted: 1 }]);
  assert.ok(emails.some((e) => e.to[0] === 'artist@example.com' && e.subject.includes('is approved')));
  restore();
});
