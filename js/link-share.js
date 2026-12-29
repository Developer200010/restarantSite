/*
 * "Customer link" popup for the staff and admin dashboards.
 * Fetches the voucher's customer link from the server, copies it to the clipboard,
 * and offers WhatsApp / Email / Share / Open so staff can resend it to a customer who lost it.
 *
 * SospiriLinkShare.open({
 *   code: 'SOSP-XXXX-XXXX', recipient: 'Name',
 *   fetchLink: function (reissue) { return Promise<{ links: { voucher }, code, recipient_name, reissued }> },
 *   onError: function (err) { return true if handled (e.g. session ended) }
 * })
 */
(function () {
  'use strict';
  var el = null, opts = null, link = '', lastFocus = null, busy = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function q(sel) { return el.querySelector(sel); }

  function build() {
    el = document.createElement('div');
    el.className = 'ls-backdrop';
    el.hidden = true;
    el.innerHTML =
      '<div class="ls-panel" role="dialog" aria-modal="true" aria-labelledby="lsTitle">' +
        '<button type="button" class="ls-close" data-ls="close" aria-label="Close">&times;</button>' +
        '<div class="ls-icon" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/></svg>' +
        '</div>' +
        '<h2 id="lsTitle" class="ls-title"></h2>' +
        '<p class="ls-sub" id="lsSub"></p>' +
        '<div class="ls-body" id="lsReady">' +
          '<div class="ls-row">' +
            '<input type="text" id="lsLink" readonly aria-label="Customer voucher link">' +
            '<button type="button" class="btn" data-ls="copy" id="lsCopy">Copy</button>' +
          '</div>' +
          '<div class="ls-share">' +
            '<a class="ghost" id="lsWa" target="_blank" rel="noopener noreferrer">WhatsApp</a>' +
            '<a class="ghost" id="lsMail">Email</a>' +
            '<button type="button" class="ghost" data-ls="share" id="lsShare" hidden>Share\u2026</button>' +
            '<a class="ghost" id="lsOpen" target="_blank" rel="noopener">Open</a>' +
          '</div>' +
          '<p class="ls-note">Anyone with this link can see the voucher and its QR code. Share it only with the customer.</p>' +
        '</div>' +
        '<div class="ls-body" id="lsLoading">' +
          '<div class="ls-row"><span class="sk" style="width:100%;height:46px;border-radius:10px"></span></div>' +
          '<div class="ls-share"><span class="sk" style="width:110px;height:38px"></span><span class="sk" style="width:90px;height:38px"></span><span class="sk" style="width:80px;height:38px"></span></div>' +
        '</div>' +
        '<div class="ls-body" id="lsReissue">' +
          '<div class="ls-warn">Creating a new link <b>disables the old link and QR code</b> (including any printed or downloaded voucher). ' +
          'The balance is not affected. The customer must use the new link.</div>' +
          '<div class="ls-actions"><button type="button" class="btn" data-ls="reissue">Create new link</button>' +
          '<button type="button" class="ghost" data-ls="close">Cancel</button></div>' +
        '</div>' +
        '<p class="err ls-err" id="lsErr" role="alert"></p>' +
      '</div>';
    document.body.appendChild(el);

    el.addEventListener('click', function (e) {
      if (e.target === el) return close();
      var b = e.target.closest('[data-ls]');
      if (!b) return;
      var act = b.getAttribute('data-ls');
      if (act === 'close') close();
      else if (act === 'copy') copy(true);
      else if (act === 'share') nativeShare();
      else if (act === 'reissue') reissue();
    });
    q('#lsLink').addEventListener('focus', function () { this.select(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && el && !el.hidden) close(); });
  }

  function state(name, title, sub) {
    q('#lsReady').hidden = name !== 'ready';
    q('#lsLoading').hidden = name !== 'loading';
    q('#lsReissue').hidden = name !== 'reissue';
    q('.ls-icon').className = 'ls-icon' + (name === 'reissue' ? ' is-warn' : name === 'ready' ? ' is-ok' : '');
    q('#lsTitle').textContent = title;
    q('#lsSub').innerHTML = sub || '';
  }

  function message(code, name) {
    return 'Hi' + (name ? ' ' + name : '') + ', here is your Sospiri gift card (' + code + '). ' +
      'Open this link to check your balance and show the QR code at the restaurant:\n' + link;
  }

  function show(data, copiedNote) {
    link = data.links.voucher;
    var code = data.code || opts.code, name = data.recipient_name || opts.recipient || '';
    q('#lsLink').value = link;
    q('#lsOpen').href = link;
    q('#lsWa').href = 'https://wa.me/?text=' + encodeURIComponent(message(code, name));
    q('#lsMail').href = 'mailto:?subject=' + encodeURIComponent('Your Sospiri gift card ' + code) +
      '&body=' + encodeURIComponent(message(code, name));
    q('#lsShare').hidden = !navigator.share;
    var sub = (copiedNote || '') + 'Share it with <b>' + esc(name || 'the customer') + '</b> to check the balance of <b>' + esc(code) + '</b>.';
    copy(false).then(function (ok) {
      state('ready', ok ? (data.reissued ? 'New link created and copied' : 'Customer link copied') : (data.reissued ? 'New link created' : 'Customer link'),
        ok ? sub : sub + ' Select the link below and copy it.');
    });
    state('ready', data.reissued ? 'New link created' : 'Customer link', sub);
  }

  function copy(manual) {
    var input = q('#lsLink');
    function done(ok) {
      if (manual) {
        var btn = q('#lsCopy');
        btn.textContent = ok ? 'Copied \u2713' : 'Press Ctrl+C';
        setTimeout(function () { btn.textContent = 'Copy'; }, 1800);
      }
      return ok;
    }
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      return navigator.clipboard.writeText(link).then(function () { return done(true); }, function () { return fallback(); });
    }
    return Promise.resolve(fallback());
    function fallback() {
      input.focus(); input.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      return done(ok);
    }
  }

  function nativeShare() {
    if (!navigator.share) return;
    navigator.share({ title: 'Sospiri gift card', text: message(opts.code, opts.recipient), url: link }).catch(function () {});
  }

  function failed(err) {
    if (opts.onError && opts.onError(err)) { close(); return; }
    if (err.code === 'LINK_NEEDS_REISSUE') {
      state('reissue', 'Original link not available',
        esc(err.message.split('. Create')[0]) + '. You can create a new link for <b>' + esc(opts.code) + '</b>.');
      return;
    }
    state('error', 'Could not get the link', '');
    q('#lsErr').textContent = err.message;
  }

  function load(reissueIt) {
    busy = true;
    q('#lsErr').textContent = '';
    state('loading', reissueIt ? 'Creating a new link\u2026' : 'Getting customer link\u2026', '');
    opts.fetchLink(reissueIt).then(function (data) {
      show(data, data.reissued ? 'The old link and QR code no longer work. ' : '');
    }).catch(failed).then(function () { busy = false; });
  }

  function reissue() {
    if (busy) return;
    SospiriConfirm.open({
      title: 'Create a new link?', message: 'For ' + opts.code + '. The old link and QR code will stop working.',
      confirmLabel: 'Create new link', danger: true
    }).then(function (ok) { if (ok) load(true); });
  }

  function open(options) {
    if (!el) build();
    opts = options;
    lastFocus = document.activeElement;
    el.hidden = false;
    document.body.classList.add('ls-open');
    load(false);
    q('.ls-close').focus();
  }

  function close() {
    if (!el) return;
    el.hidden = true;
    document.body.classList.remove('ls-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  window.SospiriLinkShare = { open: open, close: close };
})();
