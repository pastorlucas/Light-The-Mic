/* Registration form: solo/group toggle, group members, under-18 guardian handling. */
(function () {
  'use strict';
  var form = document.getElementById('register-form');
  var cfgEl = document.getElementById('reg-config');
  if (!form || !cfgEl) return;
  var cfg = JSON.parse(cfgEl.textContent);

  function ageOn(dob, ref) {
    var a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob || '');
    var r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ref || '');
    if (!a || !r) return null;
    var age = +r[1] - +a[1];
    if (+r[2] < +a[2] || (+r[2] === +a[2] && +r[3] < +a[3])) age--;
    return age;
  }

  var groupSection = form.querySelector('[data-group-section]');
  var guardianSection = form.querySelector('[data-guardian-section]');
  var guardianConsent = form.querySelector('[data-guardian-consent]');
  var membersBox = form.querySelector('[data-members]');
  var membersInput = form.querySelector('input[name=members]');
  var addBtn = form.querySelector('[data-add-member]');
  var dob = form.querySelector('#dob');
  var dobHint = document.createElement('small');
  dobHint.className = 'hint age-hint';
  dob.parentNode.appendChild(dobHint);

  function isGroup() {
    var r = form.querySelector('input[name=isGroup]:checked');
    return r && r.value === '1';
  }

  function memberRow() {
    var row = document.createElement('div');
    row.className = 'member-row';
    row.innerHTML =
      '<div class="form-grid two">' +
      '<label>Performer name<input data-m="name" maxlength="100"></label>' +
      '<label>Date of birth<input data-m="dob" type="date"></label>' +
      '</div>' +
      '<div class="member-guardian" hidden><p class="hint">This performer is under 18. Their parent/guardian:</p><div class="form-grid two">' +
      '<label>Guardian name<input data-m="guardianName" maxlength="100"></label>' +
      '<label>Relationship<input data-m="guardianRelationship" maxlength="60" placeholder="e.g. Father"></label>' +
      '<label>Guardian mobile<input data-m="guardianMobile" type="tel" inputmode="tel"></label>' +
      '</div></div>' +
      '<button type="button" class="btn btn-link small" data-remove-member>Remove performer</button>';
    return row;
  }

  function sync() {
    var group = isGroup();
    groupSection.hidden = !group;
    var members = [];
    var anyMinor = false;
    membersBox.querySelectorAll('.member-row').forEach(function (row, i) {
      var get = function (k) { var el = row.querySelector('[data-m="' + k + '"]'); return el ? el.value.trim() : ''; };
      var a = ageOn(get('dob'), cfg.refDate);
      var minor = a !== null && a < 18;
      row.querySelector('.member-guardian').hidden = !minor;
      row.dataset.index = String(i + 2);
      if (minor) anyMinor = true;
      members.push({ name: get('name'), dob: get('dob'), guardianName: get('guardianName'), guardianRelationship: get('guardianRelationship'), guardianMobile: get('guardianMobile') });
    });
    membersInput.value = JSON.stringify(group ? members : []);
    addBtn.hidden = membersBox.querySelectorAll('.member-row').length >= cfg.groupMax - 1;

    var age = ageOn(dob.value, cfg.refDate);
    var selfMinor = age !== null && age < 18;
    guardianSection.hidden = !selfMinor;
    ['guardianName', 'guardianRelationship', 'guardianMobile'].forEach(function (n) {
      var el = form.querySelector('[name=' + n + ']');
      if (el) el.required = selfMinor;
    });
    var needConsent = selfMinor || (group && anyMinor);
    guardianConsent.hidden = !needConsent;
    guardianConsent.querySelector('input').required = needConsent;
    if (age === null) dobHint.textContent = '';
    else if (age < cfg.minAge || age > cfg.maxAge) dobHint.textContent = 'You will be ' + age + ' on the event date. Eligible ages are ' + cfg.minAge + '–' + cfg.maxAge + '.';
    else dobHint.textContent = 'You will be ' + age + ' on the event date.' + (selfMinor ? ' A parent/guardian must consent.' : '');
  }

  addBtn.addEventListener('click', function () {
    membersBox.appendChild(memberRow());
    sync();
    var inputs = membersBox.querySelectorAll('.member-row:last-child input');
    if (inputs[0]) inputs[0].focus();
  });
  membersBox.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-remove-member]');
    if (b) { b.closest('.member-row').remove(); sync(); }
  });
  form.addEventListener('input', sync);
  form.addEventListener('change', function (ev) {
    if (ev.target.name === 'isGroup' && isGroup() && !membersBox.querySelector('.member-row')) membersBox.appendChild(memberRow());
    sync();
  });
  window.LTM = window.LTM || {};
  window.LTM.beforeSubmit = sync;
  sync();
})();
