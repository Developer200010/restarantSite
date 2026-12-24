/* Shared sign-in screen behaviour for the staff and admin pages:
   show/hide password, loading state, and development-only prefill of test credentials. */
(function () {
  'use strict';
  var form = document.getElementById('loginForm');
  if (!form) return;

  var user = document.getElementById('lUser');
  var pass = document.getElementById('lPass');
  var toggle = document.getElementById('togglePass');
  var submit = form.querySelector('button[type=submit]');
  var role = form.getAttribute('data-role') || 'staff';
  var devAccount = null;

  toggle.addEventListener('click', function () {
    var show = pass.type === 'password';
    pass.type = show ? 'text' : 'password';
    toggle.textContent = show ? 'Hide' : 'Show';
    toggle.setAttribute('aria-pressed', show ? 'true' : 'false');
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    pass.focus();
  });

  function prefill() {
    if (!devAccount) return;
    if (!user.value) user.value = devAccount.username;
    if (!pass.value) pass.value = devAccount.password;
    document.getElementById('devNote').hidden = false;
  }

  // The server only answers this in simulate (development) mode. In production it returns 404 and nothing is filled.
  SospiriApi.get('/api/staff/dev-login').then(function (d) {
    devAccount = d[role] || null;
    prefill();
  }).catch(function () { /* not available: leave the form empty */ });

  window.SospiriAuthUI = {
    prefill: prefill,
    busy: function (on) {
      if (on) SospiriBusy.start(submit, 'Signing in\u2026');
      else SospiriBusy.stop(submit);
    }
  };
})();
