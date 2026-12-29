/*
 * Account menu (staff and admin). On phones and tablets the sidebar collapses to a top bar, and the
 * avatar opens a dropdown with the person's name, username, role and Sign out. On desktop the same
 * details are always visible in the sidebar, so the avatar does nothing there.
 */
(function () {
  'use strict';
  var wrap = document.querySelector('.side-user');
  var avatar = document.getElementById('avatar');
  var menu = document.getElementById('userMenu');
  if (!wrap || !avatar || !menu) return;
  var compact = window.matchMedia('(max-width: 900px)');

  function setOpen(open, refocus) {
    wrap.classList.toggle('is-open', open);
    avatar.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open && refocus) avatar.focus();
  }
  function isOpen() { return wrap.classList.contains('is-open'); }

  avatar.addEventListener('click', function () {
    if (!compact.matches) return;
    setOpen(!isOpen());
    if (isOpen()) document.getElementById('logoutBtn').focus();
  });
  document.addEventListener('click', function (e) {
    if (isOpen() && !wrap.contains(e.target)) setOpen(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && isOpen()) setOpen(false, true);
  });
  // Close when the screen grows to desktop size (the details are in the sidebar there).
  var onChange = function () { if (!compact.matches) setOpen(false); };
  if (compact.addEventListener) compact.addEventListener('change', onChange); else compact.addListener(onChange);
  // Close after choosing a menu item or moving to another page.
  window.addEventListener('hashchange', function () { setOpen(false); });
})();
