/* Staff dashboard: overview, redemption and history.
   The current view (#overview, #redeem, #history) and the open voucher (?c=CODE) live in the URL,
   so a page refresh brings the staff member back to exactly the same screen with fresh data. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  // Same status names as the reports: Issued = unused, Active = partly used, Redeemed = fully used.
  var STATUS = {
    pending_payment: 'Pending payment', active: 'Issued', partially_redeemed: 'Active',
    fully_redeemed: 'Redeemed', expired: 'Expired', cancelled: 'Voided', refunded: 'Refunded'
  };
  var VIEWS = {
    overview: ['Today', 'Overview'],
    redeem: ['Vouchers', 'Redeem a voucher'],
    history: ['Records', 'Redemption history']
  };
  var me = null;
  var rules = { requireBillPhoto: false };
  var billPhoto = null;    // shrunk JPEG (data URL) of the bill, sent with the redemption
  var current = null;      // { code } or { token } for the voucher on screen
  var balanceCents = 0;
  var minSpendCents = 0;   // free promo vouchers: the bill must reach this amount

  /* ---------- Helpers ---------- */
  function money(c) { return 'SGD ' + (c / 100).toFixed(2); }
  function fmt(iso) {
    if (!iso) return '\u2014';
    return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Singapore' });
  }
  function fmtDate(iso) {
    if (!iso) return '\u2014';
    return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Singapore' });
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function badge(status) { return '<span class="badge s-' + esc(status) + '">' + esc(STATUS[status] || status) + '</span>'; }
  function setText(id, msg) { $(id).textContent = msg || ''; }
  function newKey() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }
  function codeLink(code) {
    return '<span class="copyable"><a href="?c=' + encodeURIComponent(code) + '#redeem">' + esc(code) + '</a>' + SospiriCopy.btn(code, 'voucher code') + '</span>';
  }
  // POS receipt / check no. with a copy icon (a dash when there is none).
  function receipt(no) {
    return no ? '<span class="copyable">' + esc(no) + SospiriCopy.btn(no, 'receipt no.') + '</span>' : '\u2014';
  }
  // Returns true when the session has expired (and shows the sign-in screen).
  function sessionEnded(err) {
    if (err && err.status === 401) { showLogin('Your session has ended. Please sign in again.'); return true; }
    return false;
  }
  // A table cell with its column name, shown as the row label when tables become cards on phones.
  function cell(label, html, cls) {
    return '<td data-label="' + esc(label) + '"' + (cls ? ' class="' + cls + '"' : '') + '>' + html + '</td>';
  }
  function emptyRow(cols, text) { return '<tr><td colspan="' + cols + '" class="empty">' + esc(text) + '</td></tr>'; }

  /* ---------- Sign-in / sign-out ---------- */
  function showLogin(message) {
    me = null;
    SospiriSkel.bootDone();
    document.body.classList.add('signed-out');
    $('app').hidden = true;
    $('loginPanel').hidden = false;
    setText('loginErr', message);
    SospiriAuthUI.prefill();
  }
  function showApp(user) {
    // Marketing and finance accounts do not redeem: take them to the admin dashboard (same sign-in session).
    if ((user.permissions || []).indexOf('redeem') < 0) {
      setText('loginErr', '');
      SospiriSkel.bootDone();
      location.replace('../admin/');
      return;
    }
    me = user;
    rules = user.rules || rules;
    $('photoReq').textContent = rules.requireBillPhoto ? 'required' : 'optional';
    SospiriSkel.bootDone();
    document.body.classList.remove('signed-out');
    $('loginPanel').hidden = true;
    $('app').hidden = false;
    $('whoName').textContent = user.fullName || user.username;
    $('whoUser').textContent = '@' + user.username;
    $('whoRole').textContent = (user.roleLabel || user.role) + (user.staffCode ? ' \u00B7 ' + user.staffCode : '');
    $('avatar').textContent = user.username.charAt(0);
    showView(currentView());
  }

  SospiriApi.get('/api/staff/me').then(showApp).catch(function () { showLogin(''); });

  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    setText('loginErr', '');
    var username = $('lUser').value.trim(), password = $('lPass').value;
    if (!username || !password) return setText('loginErr', 'Enter your username and password.');
    SospiriAuthUI.busy(true);
    SospiriApi.post('/api/staff/login', { username: username, password: password })
      .then(function (user) { $('lPass').value = ''; showApp(user); })
      .catch(function (err) { setText('loginErr', err.message); })
      .then(function () { SospiriAuthUI.busy(false); });
  });

  $('logoutBtn').addEventListener('click', function () {
    if (SospiriBusy.isBusy($('logoutBtn'))) return;
    SospiriConfirm.open({ title: 'Sign out?', message: 'You will need to sign in again to redeem vouchers.', confirmLabel: 'Sign out' }).then(function (ok) {
      if (!ok) return;
      SospiriBusy.run($('logoutBtn'), 'Signing out\u2026', SospiriApi.post('/api/staff/logout').catch(function () {})).then(function () {
        current = null;
        history.replaceState(null, '', location.pathname);
        showLogin('');
      });
    });
  });

  /* ---------- Views (hash routing) ---------- */
  function urlVoucher() {
    var p = new URLSearchParams(location.search);
    if (p.get('t')) return { token: p.get('t') };
    if (p.get('c')) return { code: p.get('c') };
    return null;
  }
  function currentView() {
    var v = location.hash.replace('#', '');
    if (VIEWS[v]) return v;
    return urlVoucher() ? 'redeem' : 'overview';
  }
  function showView(name) {
    Object.keys(VIEWS).forEach(function (k) { $('view-' + k).hidden = k !== name; });
    document.querySelectorAll('.side-nav a').forEach(function (a) {
      a.classList.toggle('is-on', a.getAttribute('data-view') === name);
    });
    $('viewEyebrow').textContent = VIEWS[name][0];
    $('viewTitle').textContent = VIEWS[name][1];
    load(name);
  }
  function load(name) {
    if (name === 'overview') return loadOverview();
    if (name === 'history') return loadHistory();
    return restoreVoucher();
  }
  window.addEventListener('hashchange', function () { if (me) showView(currentView()); });
  $('refreshBtn').addEventListener('click', function () {
    if (!me || SospiriBusy.isBusy($('refreshBtn'))) return;
    SospiriBusy.run($('refreshBtn'), 'Refreshing\u2026', load(currentView()));
  });

  /* ---------- Overview ---------- */
  function redemptionRows(list, cols) {
    if (!list.length) return emptyRow(cols, 'No redemptions yet.');
    return list.map(function (r) {
      return '<tr>' + cell('When', esc(fmt(r.created_at))) + cell('Code', codeLink(r.code)) + cell('Recipient', esc(r.recipient_name)) +
        cell('Amount', esc(money(r.amount_cents)), 'num') + cell('Balance after', esc(money(r.balance_after_cents)), 'num') +
        cell('Receipt no.', receipt(r.bill_number)) + cell('Staff', esc(r.redeemed_by || r.staff)) + '</tr>';
    }).join('');
  }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  var OVERVIEW_STATS = ['stTodayAmount', 'stTodayCount', 'stMineAmount', 'stMineCount'];
  function loadOverview() {
    SospiriSkel.on(OVERVIEW_STATS);
    $('recentRows').innerHTML = SospiriSkel.rows(7, 5);
    return SospiriApi.get('/api/staff/overview').then(function (o) {
      $('stTodayAmount').textContent = money(o.today.amount_cents);
      $('stTodayCount').textContent = plural(o.today.count, 'redemption') + ' by all staff';
      $('stMineAmount').textContent = money(o.mine.amount_cents);
      $('stMineCount').textContent = plural(o.mine.count, 'redemption') + ' by you';
      $('recentRows').innerHTML = redemptionRows(o.recent, 7);
    }).catch(function (err) {
      if (!sessionEnded(err)) $('recentRows').innerHTML = emptyRow(7, err.message);
    }).then(function () { SospiriSkel.off(OVERVIEW_STATS); });
  }

  /* ---------- History ---------- */
  var searchTimer = null;
  function loadHistory() {
    var q = $('hSearch').value.trim();
    var url = '/api/staff/redemptions?q=' + encodeURIComponent(q) + ($('hMine').checked ? '&mine=1' : '');
    $('historyRows').innerHTML = SospiriSkel.rows(7, 6);
    return SospiriApi.get(url).then(function (r) {
      $('historyRows').innerHTML = redemptionRows(r.redemptions, 7);
    }).catch(function (err) {
      if (!sessionEnded(err)) $('historyRows').innerHTML = emptyRow(7, err.message);
    });
  }
  $('hSearch').addEventListener('input', function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadHistory, 300);
  });
  $('hMine').addEventListener('change', loadHistory);

  /* ---------- Redeem ---------- */
  function restoreVoucher() {
    var id = urlVoucher();
    if (id) return lookup(id);
    if (!current) { $('voucherBox').hidden = true; $('clearBtn').hidden = true; $('ident').focus(); }
    return Promise.resolve();
  }

  var VOUCHER_TEXT = ['vCode', 'vBalance', 'vOf'];
  var currentRecipient = '';
  function showVoucherSkeleton() {
    $('voucherBox').hidden = false;
    $('vCode').textContent = 'GIFT-2026-000000';
    SospiriCopy.set($('vCodeCopy'), '');
    $('vStatus').innerHTML = '';
    $('vBalance').textContent = 'SGD 000.00';
    $('vOf').textContent = 'remaining of SGD 000.00';
    $('vProgress').style.width = '0';
    $('vMessage').hidden = true;
    $('redeemForm').hidden = true;
    $('vLinkRow').hidden = true;
    setText('statusNote', '');
    SospiriSkel.on(VOUCHER_TEXT);
    $('vFacts').innerHTML = SospiriSkel.facts(5);
    $('vHistory').innerHTML = SospiriSkel.rows(5, 2);
  }

  function render(v, rows) {
    SospiriSkel.off(VOUCHER_TEXT);
    current = { code: v.code };
    currentRecipient = v.recipient_name;
    $('vLinkRow').hidden = false;
    balanceCents = v.balance_cents;
    // Keep the open voucher in the URL (by code, not by the secret token) so refresh restores it.
    history.replaceState(null, '', location.pathname + '?c=' + encodeURIComponent(v.code) + '#redeem');

    $('ident').value = v.code;
    $('clearBtn').hidden = false;
    $('voucherBox').hidden = false;
    $('vCode').textContent = v.code;
    SospiriCopy.set($('vCodeCopy'), v.code, 'voucher code');
    $('vStatus').innerHTML = badge(v.status);
    $('vBalance').textContent = money(v.balance_cents);
    $('vOf').textContent = 'remaining of ' + money(v.amount_cents);
    $('vProgress').style.width = (v.amount_cents ? Math.round(v.balance_cents / v.amount_cents * 100) : 0) + '%';
    if (v.personal_message) {
      $('vMessage').textContent = '\u201C' + v.personal_message + '\u201D';
      $('vMessage').hidden = false;
    } else {
      $('vMessage').hidden = true;
    }
    var facts = [
      ['Voucher', v.voucher_name || '\u2014'],
      ['Type', v.voucher_type || ({ purchase: 'Paid', promo: 'Free Promo', complimentary: 'Complimentary' })[v.source] || v.source],
      ['Min. spend', v.min_spend_cents ? money(v.min_spend_cents) : 'None'],
      ['Recipient', v.recipient_name], ['From', v.buyer_name],
      ['Issued', fmtDate(v.issued_at)], ['Valid until', fmtDate(v.expires_at)]
    ];
    $('vFacts').innerHTML = facts.map(function (f) { return '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>'; }).join('');

    var canRedeem = v.status === 'active' || v.status === 'partially_redeemed';
    $('redeemForm').hidden = !canRedeem;
    setText('statusNote', canRedeem ? '' : 'This voucher cannot be redeemed (' + (STATUS[v.status] || v.status) + ').');
    $('rAmount').max = (v.balance_cents / 100).toFixed(2);
    $('rAmount').value = '';
    $('rBill').value = '';
    $('rBillAmount').value = '';
    $('rRemarks').value = '';
    amountTouched = false;
    minSpendCents = v.min_spend_cents || 0;
    updateMinSpend();
    clearPhoto();

    $('vHistory').innerHTML = rows.length ? rows.map(function (r) {
      return '<tr>' + cell('When', esc(fmt(r.created_at))) + cell('Amount', esc(money(r.amount_cents)), 'num') +
        cell('Balance after', esc(money(r.balance_after_cents)), 'num') + cell('Receipt no.', receipt(r.bill_number)) +
        cell('Staff', esc(r.redeemed_by || r.staff)) + '</tr>';
    }).join('') : emptyRow(5, 'No redemptions yet.');
  }

  function lookup(id) {
    setText('lookupErr', ''); setText('redeemErr', ''); setText('redeemMsg', '');
    showVoucherSkeleton();
    var lookupBtn = $('lookupForm').querySelector('button[type=submit]');
    return SospiriBusy.run(lookupBtn, 'Looking up\u2026', SospiriApi.post('/api/staff/lookup', id)).then(function (res) {
      render(res.voucher, res.redemptions);
    }).catch(function (err) {
      SospiriSkel.off(VOUCHER_TEXT);
      if (sessionEnded(err)) return;
      current = null;
      $('voucherBox').hidden = true;
      history.replaceState(null, '', location.pathname + '#redeem');
      setText('lookupErr', err.message);
    });
  }

  // Customer link: copy and share it again if the customer lost it.
  $('vLinkBtn').addEventListener('click', function () {
    if (!current) return;
    var code = current.code;
    SospiriLinkShare.open({
      code: code, recipient: currentRecipient,
      fetchLink: function (reissue) { return SospiriApi.post('/api/staff/voucher-link', { code: code, reissue: reissue }); },
      onError: sessionEnded
    });
  });

  $('lookupForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var val = $('ident').value.trim();
    if (!val) return setText('lookupErr', 'Enter a voucher code.');
    // Codes are short (GIFT-2026-7KQ2M9, older SOSP-7KQ2-M9XD); QR tokens are long.
    lookup(val.length <= 24 ? { code: val.toUpperCase() } : { token: val });
  });

  $('clearBtn').addEventListener('click', function () {
    current = null;
    $('ident').value = '';
    $('voucherBox').hidden = true;
    $('clearBtn').hidden = true;
    setText('lookupErr', '');
    history.replaceState(null, '', location.pathname + '#redeem');
    $('ident').focus();
  });

  var redeemBtn = $('redeemForm').querySelector('button[type=submit]');
  var amountTouched = false; // once staff type their own voucher amount, stop filling it in for them
  function cents(id) { var n = parseFloat($(id).value); return isFinite(n) ? Math.round(n * 100) : 0; }
  // The most the voucher can cover: its balance, but never more than the bill.
  function maxApply() { var b = cents('rBillAmount'); return b > 0 ? Math.min(balanceCents, b) : balanceCents; }

  // Live minimum-spend check for free promo vouchers.
  function updateMinSpend() {
    var note = $('minSpendNote');
    if (!minSpendCents) { note.hidden = true; return; }
    var bill = cents('rBillAmount');
    note.hidden = false;
    note.className = 'min-spend' + (bill ? (bill >= minSpendCents ? ' is-met' : ' is-not-met') : '');
    note.textContent = !bill ? 'Minimum spend for this voucher: ' + money(minSpendCents) + '.'
      : bill >= minSpendCents ? 'Minimum spend of ' + money(minSpendCents) + ' met.'
      : 'Minimum spend not met: the bill must be at least ' + money(minSpendCents) + '.';
  }
  $('rBillAmount').addEventListener('input', function () {
    updateMinSpend();
    if (!amountTouched && cents('rBillAmount') > 0) $('rAmount').value = (maxApply() / 100).toFixed(2);
  });
  $('rAmount').addEventListener('input', function () { amountTouched = true; });

  function redeem(amountCents) {
    if (!current) return;
    var bill = $('rBill').value.trim();
    var billCents = cents('rBillAmount');
    var remarks = $('rRemarks').value.trim();
    if (!bill) { setText('redeemErr', 'Enter the POS receipt / check number.'); $('rBill').focus(); return; }
    if (!(billCents > 0)) { setText('redeemErr', 'Enter the bill amount (SGD) before the voucher is applied.'); $('rBillAmount').focus(); return; }
    if (minSpendCents && billCents < minSpendCents) {
      setText('redeemErr', 'Minimum spend not met. This voucher needs a bill of at least ' + money(minSpendCents) + '.');
      $('rBillAmount').focus();
      return;
    }
    if (!(amountCents > 0) || amountCents > balanceCents) {
      setText('redeemErr', 'Enter a voucher amount between SGD 0.01 and ' + money(balanceCents) + '.'); $('rAmount').focus(); return;
    }
    if (amountCents > billCents) {
      setText('redeemErr', 'The voucher amount cannot be more than the bill amount (' + money(billCents) + ').'); $('rAmount').focus(); return;
    }
    if (rules.requireBillPhoto && !billPhoto) { setText('redeemErr', 'Please take a photo of the bill first.'); return; }
    if (photoBusy) { setText('redeemErr', 'The photo is still being prepared. Try again in a moment.'); return; }
    setText('redeemErr', ''); setText('redeemMsg', '');
    SospiriConfirm.open({
      title: 'Redeem ' + money(amountCents) + '?',
      message: 'Receipt ' + bill.toUpperCase() + ' \u00B7 bill ' + money(billCents) + '. This is recorded in the audit log.',
      confirmLabel: 'Redeem'
    }).then(function (ok) { if (ok) submitRedeem(amountCents, billCents, bill, remarks); });
  }

  function submitRedeem(amountCents, billCents, bill, remarks) {
    $('redeemAll').disabled = true;
    var body = Object.assign({}, current, {
      amount: amountCents / 100, billAmount: billCents / 100, billNumber: bill, remarks: remarks,
      billPhoto: billPhoto, idempotencyKey: newKey()
    });
    SospiriBusy.run(redeemBtn, 'Redeeming ' + money(amountCents) + '\u2026', SospiriApi.post('/api/staff/redeem', body), 'Redeemed').then(function (res) {
      render(res.voucher, res.redemptions);
      setText('redeemMsg', (res.replayed ? 'This redemption was already recorded. ' : 'Redeemed ' + money(res.redeemedCents) + ' on receipt ' + bill.toUpperCase() + '. ') +
        'Remaining balance: ' + money(res.voucher.balance_cents) + '.');
    }).catch(function (err) {
      if (!sessionEnded(err)) setText('redeemErr', err.message);
    }).then(function () { $('redeemAll').disabled = false; });
  }

  $('redeemForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (SospiriBusy.isBusy(redeemBtn)) return;
    redeem(cents('rAmount'));
  });
  // Fills in the largest amount allowed (the balance, capped at the bill amount).
  $('redeemAll').addEventListener('click', function () {
    amountTouched = true;
    $('rAmount').value = (maxApply() / 100).toFixed(2);
    setText('redeemErr', '');
    $('rAmount').focus();
  });

  /* ---------- Bill photo: taken with the phone camera, shrunk in the browser before upload ---------- */
  var photoBusy = false;
  var MAX_DATA_URL = 2700000; // about 2 MB once decoded on the server

  function clearPhoto() {
    billPhoto = null;
    $('rPhoto').value = '';
    $('photoImg').removeAttribute('src');
    $('photoPreview').hidden = true;
    $('photoPick').hidden = false;
  }
  // Longest side at most `max` px, JPEG at `quality`. Returns a promise of a data URL.
  function shrink(file, max, quality) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('This file is not a photo the browser can read.')); };
      img.src = url;
    });
  }
  $('rPhoto').addEventListener('change', function () {
    var file = this.files && this.files[0];
    if (!file) return;
    setText('redeemErr', '');
    if (!/^image\//.test(file.type)) { clearPhoto(); setText('redeemErr', 'Please choose a photo.'); return; }
    photoBusy = true;
    shrink(file, 1600, 0.72).then(function (data) {
      return data.length > MAX_DATA_URL ? shrink(file, 1100, 0.6) : data;
    }).then(function (data) {
      if (data.length > MAX_DATA_URL) throw new Error('The photo is too large. Please take it again.');
      billPhoto = data;
      $('photoImg').src = data;
      $('photoPreview').hidden = false;
      $('photoPick').hidden = true;
    }).catch(function (err) {
      clearPhoto();
      setText('redeemErr', err.message);
    }).then(function () { photoBusy = false; });
  });
  $('photoRemove').addEventListener('click', function () { clearPhoto(); $('rPhoto').click(); });
})();
