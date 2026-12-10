/* Admin dashboard helpers: Facebook preview card generation after approval. */
(function () {
  'use strict';

  async function uploadOg(url, statusEl) {
    if (!window.LTMPromo) throw new Error('Promo generator not loaded');
    var blob = await window.LTMPromo.ogBlob();
    var res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
    var data = {};
    try { data = await res.json(); } catch (e) { data = {}; }
    if (!res.ok) throw new Error(data.error || 'Upload failed');
    if (statusEl) statusEl.textContent = 'Facebook preview card created ✔';
  }

  function notice(msg, cls) {
    var n = document.createElement('div');
    n.className = 'notice ' + (cls || '');
    n.setAttribute('role', 'status');
    n.textContent = msg;
    var main = document.querySelector('main');
    if (main) main.insertBefore(n, main.firstChild);
    return n;
  }

  document.addEventListener('DOMContentLoaded', function () {
    var auto = document.getElementById('og-generate');
    if (auto) {
      var n = notice('Creating the Facebook preview card…');
      uploadOg(auto.getAttribute('data-upload'), n).then(function () {
        n.classList.add('success');
        if (history.replaceState) history.replaceState(null, '', location.pathname);
      }).catch(function (e) {
        n.classList.add('error');
        n.textContent = 'Preview card could not be created (' + e.message + '). The artist photo will be used instead. Use "Regenerate Facebook preview card" to retry.';
      });
    }
    document.querySelectorAll('[data-og-regenerate]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        var n = notice('Creating the Facebook preview card…');
        uploadOg(btn.getAttribute('data-upload'), n).then(function () { n.classList.add('success'); }).catch(function (e) {
          n.classList.add('error');
          n.textContent = 'Failed: ' + e.message;
        }).finally(function () { btn.disabled = false; });
      });
    });
  });
})();
