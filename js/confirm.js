/* Custom dialogs for the staff and admin pages, used instead of the browser's alert / confirm / prompt boxes.
   Same look as the customer link pop-up. Every call returns a promise:

   SospiriConfirm.open({ title, message, confirmLabel, cancelLabel, danger })        -> true | false
   SospiriConfirm.prompt({ title, message, label, value, placeholder, type, multiline,
                           required, minLength, maxLength, confirmLabel, danger })    -> text | null (cancelled)
   SospiriConfirm.alert({ title, message, okLabel })                                   -> undefined
*/
(function () {
  'use strict';
  var box = null, state = null, lastFocus = null;

  function el(sel) { return box.querySelector(sel); }

  function build() {
    box = document.createElement('div');
    box.className = 'ls-backdrop cf-backdrop';
    box.hidden = true;
    box.innerHTML =
      '<div class="ls-panel cf-panel" role="dialog" aria-modal="true" aria-labelledby="cfTitle" aria-describedby="cfMsg">' +
        '<h2 id="cfTitle" class="cf-title"></h2>' +
        '<p id="cfMsg" class="cf-msg"></p>' +
        '<form class="cf-form" novalidate>' +
          '<label class="cf-field"><span class="cf-label"></span>' +
            '<input class="cf-input" autocomplete="off" spellcheck="false">' +
            '<textarea class="cf-input cf-textarea" rows="3"></textarea>' +
          '</label>' +
          '<p class="cf-error err" role="alert"></p>' +
          '<div class="cf-actions">' +
            '<button type="button" class="ghost" data-cf="cancel"></button>' +
            '<button type="submit" class="btn" data-cf="ok"></button>' +
          '</div>' +
        '</form>' +
      '</div>';
    document.body.appendChild(box);

    el('.cf-form').addEventListener('submit', function (e) { e.preventDefault(); accept(); });
    el('[data-cf="cancel"]').addEventListener('click', function () { close(state && state.kind === 'alert' ? undefined : cancelValue()); });
    box.addEventListener('mousedown', function (e) { if (e.target === box) close(cancelValue()); });

    // Captured first, so a pop-up underneath (e.g. customer link) does not also react to Esc or Tab.
    document.addEventListener('keydown', function (e) {
      if (!box || box.hidden) return;
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(cancelValue()); return; }
      if (e.key === 'Enter' && state.kind === 'prompt' && state.multiline && !e.shiftKey && e.target.tagName === 'TEXTAREA') {
        e.preventDefault(); accept(); return;
      }
      if (e.key === 'Tab') {
        var f = Array.prototype.filter.call(box.querySelectorAll('input, textarea, button'), function (n) { return n.offsetParent !== null && !n.disabled; });
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    }, true);
  }

  function cancelValue() { return !state ? false : state.kind === 'prompt' ? null : state.kind === 'confirm' ? false : undefined; }
  function field() { return state.multiline ? el('textarea.cf-input') : el('input.cf-input'); }

  function accept() {
    if (!state) return;
    if (state.kind === 'confirm') return close(true);
    if (state.kind === 'alert') return close(undefined);
    var v = field().value.trim();
    if (state.required && !v) return showError(state.requiredMessage || 'This field is required.');
    if (state.minLength && v.length < state.minLength) return showError('Enter at least ' + state.minLength + ' characters.');
    close(v);
  }
  function showError(msg) { el('.cf-error').textContent = msg; field().focus(); }

  function close(result) {
    if (!state) return;
    var s = state; state = null;
    box.hidden = true;
    // Keep the page locked if another pop-up (e.g. customer link) is still open underneath.
    if (!document.querySelector('.ls-backdrop:not([hidden]):not(.cf-backdrop)')) document.body.classList.remove('ls-open');
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus();
    s.resolve(result);
  }

  function show(kind, opts) {
    if (!box) build();
    if (state) close(cancelValue());
    opts = opts || {};
    return new Promise(function (resolve) {
      state = {
        kind: kind, resolve: resolve, multiline: !!opts.multiline, required: opts.required !== false,
        requiredMessage: opts.requiredMessage, minLength: opts.minLength || 0
      };
      el('.cf-title').textContent = opts.title || (kind === 'alert' ? 'Notice' : 'Are you sure?');
      el('.cf-msg').textContent = opts.message || '';
      el('.cf-error').textContent = '';

      var isPrompt = kind === 'prompt';
      el('.cf-field').hidden = !isPrompt;
      el('.cf-label').textContent = opts.label || '';
      el('input.cf-input').hidden = !isPrompt || state.multiline;
      el('textarea.cf-input').hidden = !isPrompt || !state.multiline;
      if (isPrompt) {
        var f = field();
        f.value = opts.value || '';
        f.placeholder = opts.placeholder || '';
        f.maxLength = opts.maxLength || 200;
        if (!state.multiline) f.type = opts.type || 'text';
      }

      var ok = el('[data-cf="ok"]'), cancel = el('[data-cf="cancel"]');
      ok.textContent = opts.confirmLabel || opts.okLabel || (kind === 'alert' ? 'OK' : kind === 'prompt' ? 'Save' : 'Confirm');
      ok.classList.toggle('danger-fill', !!opts.danger);
      cancel.textContent = opts.cancelLabel || 'Cancel';
      cancel.hidden = kind === 'alert';

      lastFocus = document.activeElement;
      box.hidden = false;
      document.body.classList.add('ls-open');
      // Safe defaults: type straight into the field; for confirmations Enter does not confirm by accident.
      setTimeout(function () { (isPrompt ? field() : kind === 'alert' ? ok : cancel).focus(); if (isPrompt) field().select(); }, 0);
    });
  }

  window.SospiriConfirm = {
    open: function (o) { return show('confirm', o); },
    prompt: function (o) { return show('prompt', o); },
    alert: function (o) { return show('alert', o); }
  };
})();
