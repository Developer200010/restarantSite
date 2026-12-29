/*
 * Small "copy" icon buttons next to voucher codes and POS receipt numbers (staff and admin).
 *
 *   SospiriCopy.btn(text, what)  -> HTML for a copy button, e.g. SospiriCopy.btn('BDAY-2026-7KQ2M9', 'voucher code')
 *   SospiriCopy.set(button, text) -> point an existing button at new text (hidden when text is empty)
 *
 * One click handler serves every button. It runs before row clicks, so copying a code
 * in a table does not also open the voucher.
 */
(function () {
  'use strict';
  var COPY = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
  var DONE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function btn(text, what) {
    if (!text) return '';
    var label = 'Copy ' + (what || '') + ' ' + text;
    return '<button type="button" class="copy-btn" data-copy="' + esc(text) + '" title="Copy" aria-label="' + esc(label.replace(/\s+/g, ' ')) + '">' + COPY + '</button>';
  }

  function set(el, text, what) {
    if (!el) return;
    el.setAttribute('data-copy', text || '');
    el.setAttribute('aria-label', 'Copy ' + (what ? what + ' ' : '') + (text || ''));
    el.hidden = !text;
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
  }

  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () { return fallbackCopy(text); });
    }
    return fallbackCopy(text);
  }

  function flash(el, ok) {
    clearTimeout(el._copyTimer);
    el.classList.remove('is-copied', 'is-failed');
    el.classList.add(ok ? 'is-copied' : 'is-failed');
    el.innerHTML = ok ? DONE : COPY;
    el.title = ok ? 'Copied' : 'Could not copy';
    el._copyTimer = setTimeout(function () {
      el.classList.remove('is-copied', 'is-failed');
      el.innerHTML = COPY;
      el.title = 'Copy';
    }, 1400);
  }

  // Capture phase: handled before table-row and link handlers, which never see the click.
  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('.copy-btn');
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    var text = el.getAttribute('data-copy');
    if (!text) return;
    copy(text).then(function () { flash(el, true); }, function () { flash(el, false); });
  }, true);

  window.SospiriCopy = { btn: btn, set: set, icon: COPY };
})();
