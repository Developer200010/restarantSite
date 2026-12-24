/*
 * Button loading states, shared by the staff and admin dashboards.
 *
 *   SospiriBusy.run(button, 'Saving…', promise, 'Saved')
 *
 * While the request runs the button is disabled and shows a spinner with the busy text
 * (keeping its width, so the layout does not jump). On success it can briefly show a
 * check mark with the done text, then returns to normal. On failure it returns at once.
 * The returned promise resolves/rejects exactly like the one passed in.
 */
(function () {
  'use strict';
  var SPINNER = '<span class="btn-spinner" aria-hidden="true"></span>';
  var CHECK = '<svg class="btn-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  var DONE_MS = 1200;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function isBusy(btn) { return !!(btn && btn._sbSaved); }

  function start(btn, label) {
    if (!btn || btn._sbSaved) return;
    btn._sbSaved = { html: btn.innerHTML, disabled: btn.disabled, minWidth: btn.style.minWidth };
    btn.style.minWidth = btn.offsetWidth ? btn.offsetWidth + 'px' : '';
    btn.disabled = true;
    btn.classList.add('is-busy');
    btn.setAttribute('aria-busy', 'true');
    btn.innerHTML = SPINNER + '<span class="btn-label">' + esc(label || 'Please wait\u2026') + '</span>';
  }

  function stop(btn) {
    if (!btn || !btn._sbSaved) return;
    var saved = btn._sbSaved;
    btn._sbSaved = null;
    clearTimeout(btn._sbTimer);
    btn.innerHTML = saved.html;
    btn.disabled = saved.disabled;
    btn.style.minWidth = saved.minWidth;
    btn.classList.remove('is-busy', 'is-done');
    btn.removeAttribute('aria-busy');
  }

  function done(btn, label) {
    if (!btn || !btn._sbSaved) return;
    btn.classList.remove('is-busy');
    btn.classList.add('is-done');
    btn.innerHTML = CHECK + '<span class="btn-label">' + esc(label) + '</span>';
    btn._sbTimer = setTimeout(function () { stop(btn); }, DONE_MS);
  }

  function run(btn, label, promise, doneLabel) {
    start(btn, label);
    return Promise.resolve(promise).then(function (value) {
      if (doneLabel) done(btn, doneLabel); else stop(btn);
      return value;
    }, function (err) {
      stop(btn);
      throw err;
    });
  }

  window.SospiriBusy = { run: run, start: start, stop: stop, isBusy: isBusy };
})();
