/* Public voting widget: verify once (email code or Facebook), then one vote per day. */
(function () {
  'use strict';
  var box = document.getElementById('vote-box');
  if (!box || !box.querySelector('[data-vote-button]')) return;
  var ev = box.dataset.event;
  var slug = box.dataset.slug;
  var stageName = box.dataset.stageName;
  var siteKey = box.dataset.turnstile;
  var btn = box.querySelector('[data-vote-button]');
  var panel = box.querySelector('[data-vote-panel]');
  var statusEl = box.querySelector('[data-vote-status]');
  var me = null;
  var api = '/api/events/' + encodeURIComponent(ev);

  function setStatus(msg, state) {
    statusEl.textContent = msg || '';
    statusEl.dataset.state = state || '';
  }

  async function post(url, body) {
    var res;
    try {
      res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    } catch (e) {
      // Report it like any other failure, so the button works again and the security check is renewed.
      return { ok: false, status: 0, data: { error: 'Network problem. Please check your connection and try again.' } };
    }
    var data = {};
    try { data = await res.json(); } catch (e) { data = {}; }
    return { ok: res.ok, status: res.status, data: data };
  }

  function turnstileToken(container) {
    if (!siteKey) return Promise.resolve('');
    return new Promise(function (resolve) {
      var tries = 0;
      (function wait() {
        if (window.turnstile) {
          container.innerHTML = '';
          window.turnstile.render(container, {
            sitekey: siteKey,
            callback: function (t) { resolve(t); },
            'error-callback': function () { resolve(''); },
          });
        } else if (tries++ < 50) setTimeout(wait, 200);
        else resolve('');
      })();
    });
  }

  async function refresh() {
    try {
      var res = await fetch(api + '/voter/me', { credentials: 'same-origin' });
      me = await res.json();
    } catch (e) { me = null; }
    if (me && me.votedToday) {
      btn.disabled = true;
      // Never a tick on the page of an artist who did not get the vote.
      btn.textContent = me.votedToday.slug === slug ? 'You voted for ' + stageName + ' today ✔' : 'Your vote today went to ' + me.votedToday.stageName;
      setStatus('Today you voted for ' + me.votedToday.stageName + '. You can vote again after midnight' + (me.timezoneLabel ? ' (' + me.timezoneLabel + ')' : '') + '.', 'success');
    }
  }

  function showVerify() {
    panel.hidden = false;
    panel.innerHTML = '';
    var h = document.createElement('p');
    h.className = 'vote-panel-title';
    h.textContent = 'You are voting for ' + stageName + '. Verify once to vote. It keeps voting fair: one vote per person per day.';
    panel.appendChild(h);
    if (box.dataset.facebook) {
      var fb = document.createElement('a');
      fb.className = 'btn btn-facebook';
      fb.href = '/auth/facebook/start?event=' + encodeURIComponent(ev) + '&return=' + encodeURIComponent('/' + ev + '/' + slug);
      fb.textContent = 'Continue with Facebook';
      fb.addEventListener('click', function () { try { sessionStorage.setItem('ltm_pending_vote', slug); } catch (e) {} });
      panel.appendChild(fb);
    }
    if (box.dataset.email) {
      var form = document.createElement('form');
      form.className = 'stack vote-email';
      form.innerHTML =
        '<label>Your email address<input type="email" name="email" autocomplete="email" required></label>' +
        '<div class="ts"></div>' +
        '<button class="btn btn-primary" type="submit">Send me a voting code</button>';
      panel.appendChild(form);
      var ts = form.querySelector('.ts');
      var tokenP = turnstileToken(ts);
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        var email = form.email.value.trim();
        if (!email) return;
        var b = form.querySelector('button');
        b.disabled = true;
        setStatus('Sending code…');
        var token = await tokenP;
        var r = await post(api + '/voter/email-start', { email: email, turnstile: token });
        b.disabled = false;
        if (!r.ok) { setStatus(r.data.error || 'Could not send the code.', 'error'); tokenP = turnstileToken(ts); return; }
        showCode(email, r.data.devCode);
      });
    }
    if (!box.dataset.email && !box.dataset.facebook) setStatus('Voting verification is not available right now.', 'error');
  }

  function showCode(email, devCode) {
    panel.innerHTML = '';
    var form = document.createElement('form');
    form.className = 'stack';
    form.innerHTML =
      '<p class="vote-panel-title"></p>' +
      '<label>6-digit code<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required></label>' +
      '<button class="btn btn-primary" type="submit">Verify and vote</button>' +
      '<button class="btn btn-link small" type="button" data-back>Use a different email</button>';
    form.querySelector('button[type=submit]').textContent = 'Verify and vote for ' + stageName;
    form.querySelector('.vote-panel-title').textContent = 'We sent a code to ' + email + '. Check your inbox (and spam folder).';
    panel.appendChild(form);
    if (devCode) { form.code.value = devCode; setStatus('Development mode: code ' + devCode + ' filled in automatically.'); }
    else setStatus('');
    form.code.focus();
    form.querySelector('[data-back]').addEventListener('click', showVerify);
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var b = form.querySelector('button[type=submit]');
      b.disabled = true;
      var r = await post(api + '/voter/email-verify', { email: email, code: form.code.value.trim() });
      b.disabled = false;
      if (!r.ok) { setStatus(r.data.error || 'Verification failed.', 'error'); return; }
      panel.hidden = true;
      await refresh();
      castVote();
    });
  }

  async function castVote() {
    btn.disabled = true;
    setStatus('Recording your vote…');
    var token = '';
    if (siteKey) {
      panel.hidden = false;
      panel.innerHTML = '<p class="vote-panel-title">One moment…</p><div class="ts"></div>';
      token = await turnstileToken(panel.querySelector('.ts'));
    }
    var r = await post(api + '/vote', { slug: slug, turnstile: token });
    panel.hidden = true;
    if (r.ok) {
      btn.textContent = 'You voted for ' + (r.data.stageName || stageName) + ' today ✔';
      setStatus(r.data.message || 'Thank you for voting!', 'success');
      // The voter must see who got the vote, so the page stays at the message.
      if (statusEl.scrollIntoView) statusEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (r.status === 401) { btn.disabled = false; showVerify(); setStatus(''); return; }
    if (r.data.alreadyVoted) { btn.textContent = 'You already voted today'; setStatus(r.data.error, 'success'); return; }
    btn.disabled = false;
    setStatus(r.data.error || 'Your vote could not be recorded. Please try again.', 'error');
  }

  btn.addEventListener('click', function () {
    if (me && me.verified) castVote();
    else showVerify();
  });

  refresh().then(function () {
    var params = new URLSearchParams(location.search);
    var pending = null;
    try { pending = sessionStorage.getItem('ltm_pending_vote'); sessionStorage.removeItem('ltm_pending_vote'); } catch (e) {}
    if (params.get('fb') === 'ok' && pending === slug && me && me.verified && !me.votedToday) castVote();
    else if (params.get('fb') === 'error') setStatus('Facebook verification did not complete. Please try again or use email.', 'error');
  });
})();
