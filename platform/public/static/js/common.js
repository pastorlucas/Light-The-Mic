/* Light The Mic: shared browser helpers. Plain ES2017, no dependencies.
   Designed for Facebook's and Messenger's in-app browsers (Android WebView, iOS WKWebView). */
(function () {
  'use strict';

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try { ta.setSelectionRange(0, text.length); } catch (e) { /* ignore */ }
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function flash(el, msg) {
    if (!el.dataset.label) el.dataset.label = el.textContent;
    el.textContent = msg;
    setTimeout(function () { el.textContent = el.dataset.label; }, 1800);
  }

  function resizeImage(file, max, quality) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var w = Math.round(img.naturalWidth * s);
        var h = Math.round(img.naturalHeight * s);
        var c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? resolve(b) : reject(new Error('resize failed')); }, 'image/jpeg', quality);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('image load failed')); };
      img.src = url;
    });
  }

  function clearErrors(form) {
    form.querySelectorAll('[data-error-for]').forEach(function (el) { el.textContent = ''; });
    form.querySelectorAll('.has-error').forEach(function (el) { el.classList.remove('has-error'); });
  }

  function showErrors(form, data, status) {
    status.dataset.state = 'error';
    status.textContent = (data && data.error) || 'Something went wrong. Please try again.';
    var first = null;
    var fields = (data && data.fields) || {};
    Object.keys(fields).forEach(function (k) {
      var target = form.querySelector('[data-error-for="' + k + '"]');
      if (!target && k.indexOf('member_') === 0) target = form.querySelector('[data-error-for="members"]');
      if (target) target.textContent = (target.textContent ? target.textContent + ' ' : '') + fields[k];
      var input = form.querySelector('[name="' + k + '"]');
      if (input) {
        var field = input.closest('.field') || input.closest('.check-row');
        if (field) field.classList.add('has-error');
        if (!first) first = input;
      } else if (!first && target) first = target;
    });
    if (first && first.focus) {
      first.focus();
      if (first.scrollIntoView) first.scrollIntoView({ block: 'center' });
    } else {
      status.focus();
    }
  }

  async function onAjaxSubmit(ev) {
    ev.preventDefault();
    var form = ev.currentTarget;
    if (form.dataset.confirm && !window.confirm(form.dataset.confirm)) return;
    var status = form.querySelector('[data-form-status]') || document.createElement('p');
    var btn = form.querySelector('[data-submit]');
    clearErrors(form);
    if (typeof window.LTM.beforeSubmit === 'function' && form.id === 'register-form') window.LTM.beforeSubmit(form);
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    var fd = new FormData(form);
    var photo = fd.get('photo');
    if (photo && typeof photo === 'object' && photo.size) {
      status.textContent = 'Preparing your photo…';
      try {
        var resized = await resizeImage(photo, 1080, 0.85);
        fd.set('photo', resized, 'photo.jpg');
      } catch (e) { /* send the original; the server validates it */ }
    }
    if (btn) { btn.disabled = true; btn.dataset.text = btn.dataset.text || btn.textContent; btn.textContent = 'Sending…'; }
    status.dataset.state = '';
    status.textContent = 'Sending…';
    try {
      var res = await fetch(form.action, { method: 'POST', body: fd, credentials: 'same-origin' });
      var data = {};
      try { data = await res.json(); } catch (e) { data = {}; }
      if (res.ok && data.ok) {
        if (data.statusUrl) { status.textContent = 'Registered! Opening your confirmation…'; window.location.href = data.statusUrl; return; }
        if (data.redirect) { window.location.href = data.redirect; return; }
        status.dataset.state = 'success';
        status.textContent = data.message || 'Saved.';
      } else {
        showErrors(form, data, status);
      }
    } catch (e) {
      status.dataset.state = 'error';
      status.textContent = 'Network problem. Please check your connection and try again.';
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = btn.dataset.text; }
    }
  }

  window.LTM = window.LTM || {};
  window.LTM.copyText = copyText;
  window.LTM.resizeImage = resizeImage;
  window.LTM.flash = flash;

  document.addEventListener('click', function (ev) {
    var btn = ev.target.closest && ev.target.closest('[data-copy],[data-copy-text]');
    if (btn) {
      ev.preventDefault();
      var text = btn.getAttribute('data-copy-text');
      if (!text) {
        var el = document.querySelector(btn.getAttribute('data-copy'));
        text = el ? (el.value !== undefined ? el.value : el.textContent) : '';
      }
      copyText(text).then(function (ok) {
        flash(btn, ok ? 'Copied!' : 'Press and hold to copy');
        if (ok && btn.dataset.logUrl) {
          fetch(btn.dataset.logUrl, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ template: btn.dataset.logTemplate, recipient: btn.dataset.logRecipient }),
          }).catch(function () {});
        }
      });
      return;
    }
    var confirmBtn = ev.target.closest && ev.target.closest('button[data-confirm]');
    if (confirmBtn && !window.confirm(confirmBtn.getAttribute('data-confirm'))) ev.preventDefault();
  });

  document.addEventListener('submit', function (ev) {
    var form = ev.target;
    if (form.hasAttribute('data-ajax-form')) return;
    if (form.dataset.confirm && !window.confirm(form.dataset.confirm)) ev.preventDefault();
  }, true);

  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('form[data-ajax-form]').forEach(function (f) { f.addEventListener('submit', onAjaxSubmit); });

    document.querySelectorAll('[data-share-root]').forEach(function (root) {
      var nat = root.querySelector('[data-share-native]');
      if (nat && navigator.share) {
        nat.hidden = false;
        nat.addEventListener('click', function () {
          navigator.share({ title: document.title, text: root.dataset.text, url: root.dataset.url }).catch(function () {});
        });
      }
    });

    document.querySelectorAll('input[type=file][name=photo]').forEach(function (input) {
      var preview = input.closest('.field') && input.closest('.field').querySelector('[data-photo-preview]');
      if (!preview) return;
      input.addEventListener('change', function () {
        var f = input.files && input.files[0];
        if (!f) { preview.hidden = true; return; }
        preview.src = URL.createObjectURL(f);
        preview.hidden = false;
      });
    });
  });
})();
