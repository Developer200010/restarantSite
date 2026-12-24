/* Staff dashboard: overview, redemption and history.
   The current view (#overview, #redeem, #history) and the open voucher (?c=CODE) live in the URL,
   so a page refresh brings the staff member back to exactly the same screen with fresh data. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  var STATUS = {
    pending_payment: 'Pending payment', active: 'Active', partially_redeemed: 'Partially redeemed',
    fully_redeemed: 'Fully redeemed', expired: 'Expired', cancelled: 'Cancelled', refunded: 'Refunded'
  };
  var VIEWS = {
    overview: ['Today', 'Overview'],
    redeem: ['Vouchers', 'Redeem a voucher'],
    history: ['Records', 'Redemption history']
  };
  var me = null;
  var current = null;      // { code } or { token } for the voucher on screen
  var balanceCents = 0;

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
  function codeLink(code) { return '<a href="?c=' + encodeURIComponent(code) + '#redeem">' + esc(code) + '</a>'; }
  // Returns true when the session has expired (and shows the sign-in screen).
  function sessionEnded(err) {
    if (err && err.status === 401) { showLogin('Your session has ended. Please sign in again.'); return true; }
    return false;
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
    me = user;
    SospiriSkel.bootDone();
    document.body.classList.remove('signed-out');
    $('loginPanel').hidden = true;
    $('app').hidden = false;
    $('whoName').textContent = user.username;
    $('whoRole').textContent = user.role;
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
    SospiriBusy.run($('logoutBtn'), 'Signing out\u2026', SospiriApi.post('/api/staff/logout').catch(function () {})).then(function () {
      current = null;
      history.replaceState(null, '', location.pathname);
      showLogin('');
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
      return '<tr><td>' + esc(fmt(r.created_at)) + '</td><td>' + codeLink(r.code) + '</td><td>' + esc(r.recipient_name) +
        '</td><td class="num">' + esc(money(r.amount_cents)) + '</td><td class="num">' + esc(money(r.balance_after_cents)) +
        '</td><td>' + esc(r.staff) + '</td></tr>';
    }).join('');
  }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  var OVERVIEW_STATS = ['stTodayAmount', 'stTodayCount', 'stMineAmount', 'stMineCount'];
  function loadOverview() {
    SospiriSkel.on(OVERVIEW_STATS);
    $('recentRows').innerHTML = SospiriSkel.rows(6, 5);
    return SospiriApi.get('/api/staff/overview').then(function (o) {
      $('stTodayAmount').textContent = money(o.today.amount_cents);
      $('stTodayCount').textContent = plural(o.today.count, 'redemption') + ' by all staff';
      $('stMineAmount').textContent = money(o.mine.amount_cents);
      $('stMineCount').textContent = plural(o.mine.count, 'redemption') + ' by you';
      $('recentRows').innerHTML = redemptionRows(o.recent, 6);
    }).catch(function (err) {
      if (!sessionEnded(err)) $('recentRows').innerHTML = emptyRow(6, err.message);
    }).then(function () { SospiriSkel.off(OVERVIEW_STATS); });
  }

  /* ---------- History ---------- */
  var searchTimer = null;
  function loadHistory() {
    var q = $('hSearch').value.trim();
    var url = '/api/staff/redemptions?q=' + encodeURIComponent(q) + ($('hMine').checked ? '&mine=1' : '');
    $('historyRows').innerHTML = SospiriSkel.rows(6, 6);
    return SospiriApi.get(url).then(function (r) {
      $('historyRows').innerHTML = redemptionRows(r.redemptions, 6);
    }).catch(function (err) {
      if (!sessionEnded(err)) $('historyRows').innerHTML = emptyRow(6, err.message);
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
    $('vCode').textContent = 'SOSP-0000-0000';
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
    $('vHistory').innerHTML = SospiriSkel.rows(4, 2);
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
      ['Recipient', v.recipient_name], ['From', v.buyer_name],
      ['Type', v.source === 'complimentary' ? 'Complimentary' : 'Purchased'],
      ['Issued', fmtDate(v.issued_at)], ['Valid until', fmtDate(v.expires_at)]
    ];
    $('vFacts').innerHTML = facts.map(function (f) { return '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>'; }).join('');

    var canRedeem = v.status === 'active' || v.status === 'partially_redeemed';
    $('redeemForm').hidden = !canRedeem;
    setText('statusNote', canRedeem ? '' : 'This voucher cannot be redeemed (' + (STATUS[v.status] || v.status) + ').');
    $('rAmount').max = (v.balance_cents / 100).toFixed(2);
    $('rAmount').value = '';

    $('vHistory').innerHTML = rows.length ? rows.map(function (r) {
      return '<tr><td>' + esc(fmt(r.created_at)) + '</td><td class="num">' + esc(money(r.amount_cents)) +
        '</td><td class="num">' + esc(money(r.balance_after_cents)) + '</td><td>' + esc(r.staff) + '</td></tr>';
    }).join('') : emptyRow(4, 'No redemptions yet.');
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
    lookup(/^SOSP-/i.test(val) ? { code: val.toUpperCase() } : { token: val });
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
  function redeem(cents, btn) {
    if (!current) return;
    if (!(cents > 0) || cents > balanceCents) {
      setText('redeemErr', 'Enter an amount between SGD 0.01 and ' + money(balanceCents) + '.');
      return;
    }
    setText('redeemErr', ''); setText('redeemMsg', '');
    if (!window.confirm('Redeem ' + money(cents) + ' from this voucher? This is recorded in the audit log.')) return;

    var other = btn === redeemBtn ? $('redeemAll') : redeemBtn;
    other.disabled = true;
    var body = Object.assign({}, current, { amount: cents / 100, idempotencyKey: newKey() });
    SospiriBusy.run(btn, 'Redeeming ' + money(cents) + '\u2026', SospiriApi.post('/api/staff/redeem', body), 'Redeemed').then(function (res) {
      render(res.voucher, res.redemptions);
      setText('redeemMsg', (res.replayed ? 'This redemption was already recorded. ' : 'Redeemed ' + money(res.redeemedCents) + '. ') +
        'Remaining balance: ' + money(res.voucher.balance_cents) + '.');
    }).catch(function (err) {
      if (!sessionEnded(err)) setText('redeemErr', err.message);
    }).then(function () { other.disabled = false; });
  }

  $('redeemForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (SospiriBusy.isBusy(redeemBtn)) return;
    redeem(Math.round(parseFloat($('rAmount').value) * 100), redeemBtn);
  });
  $('redeemAll').addEventListener('click', function () { redeem(balanceCents, $('redeemAll')); });
})();
