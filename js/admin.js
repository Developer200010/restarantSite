/* Admin dashboard. The current view and an open voucher live in the URL hash
   (#vouchers, #vouchers/12, #audit ...), so a refresh restores the same screen with fresh data. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  var STATUS = {
    pending_payment: 'Pending payment', active: 'Active', partially_redeemed: 'Partially redeemed',
    fully_redeemed: 'Fully redeemed', expired: 'Expired', cancelled: 'Cancelled', refunded: 'Refunded'
  };
  var STATUS_ORDER = ['active', 'partially_redeemed', 'fully_redeemed', 'pending_payment', 'expired', 'cancelled', 'refunded'];
  var ACTIONS = {
    checkout_started: 'Checkout started', payment_succeeded: 'Payment succeeded', payment_failed: 'Payment failed',
    voucher_issued: 'Voucher issued', redeemed: 'Redeemed', cancelled: 'Cancelled', refunded: 'Refunded',
    complimentary_created: 'Complimentary voucher created', settings_changed: 'Settings changed',
    amounts_added: 'Amounts added', amounts_updated: 'Amounts updated', amounts_removed: 'Amounts removed',
    default_validity_changed: 'Default validity changed',
    link_viewed: 'Customer link copied', link_reissued: 'New customer link created'
  };
  var VIEWS = {
    overview: ['Dashboard', 'Overview'],
    vouchers: ['Gift vouchers', 'All vouchers'],
    redemptions: ['Records', 'Redemptions'],
    complimentary: ['Issue', 'Complimentary voucher'],
    settings: ['Configuration', 'Settings'],
    audit: ['Records', 'Audit log']
  };
  var me = null;

  /* ---------- Helpers ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(c) { return 'SGD ' + (c / 100).toFixed(2); }
  function fmt(iso) {
    if (!iso) return '\u2014';
    return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Singapore' });
  }
  function fmtDate(iso) {
    if (!iso) return '\u2014';
    return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Singapore' });
  }
  function badge(status) { return '<span class="badge s-' + esc(status) + '">' + esc(STATUS[status] || status) + '</span>'; }
  function setText(id, msg) { $(id).textContent = msg || ''; }
  function emptyRow(cols, text) { return '<tr><td colspan="' + cols + '" class="empty">' + esc(text) + '</td></tr>'; }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
  function details(obj) {
    return Object.keys(obj || {}).map(function (k) {
      var val = obj[k];
      if (/_cents$/.test(k) && typeof val === 'number') return k.replace(/_cents$/, '').replace(/_/g, ' ') + ': ' + money(val);
      if (/_cents$/.test(k) && Array.isArray(val)) return k.replace(/_cents$/, '').replace(/_/g, ' ') + ': ' + val.map(money).join(', ');
      if (k === 'active') return val ? 'put on sale' : 'hidden from sale';
      if (Array.isArray(val)) val = val.join(', ');
      return k.replace(/_/g, ' ') + ': ' + val;
    }).join(' \u00B7 ');
  }
  // Every admin request goes through here so an expired session drops back to sign-in.
  function api(promise) {
    return promise.catch(function (err) {
      if (err.status === 401 || err.status === 403) showLogin(err.status === 401 ? 'Your session has ended. Please sign in again.' : err.message);
      throw err;
    });
  }
  function debounce(fn, ms) {
    var t = null;
    return function () { clearTimeout(t); t = setTimeout(fn, ms); };
  }

  /* ---------- Sign-in / sign-out ---------- */
  function showLogin(message) {
    me = null;
    SospiriSkel.bootDone();
    shownView = null; // force a fresh load of the current view after the next sign-in
    document.body.classList.add('signed-out');
    $('app').hidden = true;
    $('drawer').hidden = true;
    $('loginPanel').hidden = false;
    setText('loginErr', message);
    SospiriAuthUI.prefill();
  }
  function start(user) {
    if (user.role !== 'admin') return showLogin('This account does not have admin access.');
    me = user;
    SospiriSkel.bootDone();
    document.body.classList.remove('signed-out');
    $('loginPanel').hidden = true;
    $('app').hidden = false;
    $('whoName').textContent = user.username;
    $('whoRole').textContent = user.role;
    $('avatar').textContent = user.username.charAt(0);
    route();
  }
  SospiriApi.get('/api/staff/me').then(start).catch(function () { showLogin(''); });

  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault(); setText('loginErr', '');
    var username = $('lUser').value.trim(), password = $('lPass').value;
    if (!username || !password) return setText('loginErr', 'Enter your username and password.');
    SospiriAuthUI.busy(true);
    SospiriApi.post('/api/staff/login', { username: username, password: password })
      .then(function (user) { $('lPass').value = ''; start(user); })
      .catch(function (err) { setText('loginErr', err.message); })
      .then(function () { SospiriAuthUI.busy(false); });
  });
  $('logoutBtn').addEventListener('click', function () {
    SospiriBusy.run($('logoutBtn'), 'Signing out\u2026', SospiriApi.post('/api/staff/logout').catch(function () {}))
      .then(function () { showLogin(''); });
  });

  /* ---------- Routing: #view or #vouchers/<id> ---------- */
  function parseHash() {
    var parts = location.hash.replace('#', '').split('/');
    var view = VIEWS[parts[0]] ? parts[0] : 'overview';
    var id = view === 'vouchers' && /^\d+$/.test(parts[1] || '') ? Number(parts[1]) : null;
    return { view: view, id: id };
  }
  var shownView = null;
  function route() {
    if (!me) return;
    var r = parseHash();
    if (r.view !== shownView) {
      shownView = r.view;
      Object.keys(VIEWS).forEach(function (k) { $('view-' + k).hidden = k !== r.view; });
      document.querySelectorAll('.side-nav a').forEach(function (a) {
        a.classList.toggle('is-on', a.getAttribute('data-view') === r.view);
      });
      $('viewEyebrow').textContent = VIEWS[r.view][0];
      $('viewTitle').textContent = VIEWS[r.view][1];
      // Form-style pages are centred; list pages use the full width.
      $('app').classList.toggle('centered', r.view === 'settings' || r.view === 'complimentary');
      setText('adminMsg', '');
      load(r.view);
    }
    if (r.id) openDrawer(r.id); else $('drawer').hidden = true;
  }
  function load(view) {
    if (view === 'overview') return loadOverview();
    if (view === 'vouchers') return loadVouchers();
    if (view === 'redemptions') return loadRedemptions();
    if (view === 'settings') return loadSettings();
    if (view === 'audit') return loadAudit();
    return Promise.resolve();
  }
  window.addEventListener('hashchange', route);
  $('refreshBtn').addEventListener('click', function () {
    if (!me || SospiriBusy.isBusy($('refreshBtn'))) return;
    var r = parseHash();
    SospiriBusy.run($('refreshBtn'), 'Refreshing\u2026', Promise.all([load(shownView), r.id ? openDrawer(r.id) : null]));
  });

  /* ---------- Overview ---------- */
  var OVERVIEW_STATS = ['stOutstanding', 'stSold', 'stSoldCount', 'stRedeemed', 'stComp', 'stToday', 'stTodayCount'];
  function loadOverview() {
    SospiriSkel.on(OVERVIEW_STATS);
    $('statusList').innerHTML = SospiriSkel.statusRows(STATUS_ORDER.length);
    $('activityList').innerHTML = SospiriSkel.list(5);
    return api(SospiriApi.get('/api/admin/summary')).then(function (s) {
      $('stOutstanding').textContent = money(s.outstanding_cents);
      $('stSold').textContent = money(s.sold.amount_cents);
      $('stSoldCount').textContent = plural(s.sold.count, 'voucher') + ' purchased';
      $('stRedeemed').textContent = money(s.redeemed_cents);
      $('stComp').textContent = plural(s.complimentary.count, 'complimentary voucher') + ' (' + money(s.complimentary.amount_cents) + ')';
      $('stToday').textContent = money(s.today.amount_cents);
      $('stTodayCount').textContent = plural(s.today.count, 'redemption');

      var byStatus = {};
      var total = 0;
      s.byStatus.forEach(function (r) { byStatus[r.status] = r; total += r.count; });
      $('statusList').innerHTML = STATUS_ORDER.map(function (st) {
        var r = byStatus[st] || { count: 0, balance_cents: 0 };
        var pct = total ? Math.round(r.count / total * 100) : 0;
        return '<li><a href="#vouchers" data-status="' + st + '" style="text-decoration:none">' + badge(st) + '</a>' +
          '<span class="bar"><span style="width:' + pct + '%"></span></span><b>' + r.count + '</b></li>';
      }).join('');

      $('activityList').innerHTML = s.recentActivity.length ? s.recentActivity.map(activityItem).join('')
        : '<li class="muted">No activity yet.</li>';
    }).catch(function (err) {
      if (err.status === 401) return;
      $('statusList').innerHTML = '';
      $('activityList').innerHTML = '<li class="err">' + esc(err.message) + '</li>';
    }).then(function () { SospiriSkel.off(OVERVIEW_STATS); });
  }
  function activityItem(a) {
    var voucher = a.code ? ' <a href="#vouchers/' + a.voucher_id + '">' + esc(a.code) + '</a>' : '';
    return '<li><time>' + esc(fmt(a.created_at)) + '</time><span><b>' + esc(ACTIONS[a.action] || a.action) + '</b>' +
      voucher + ' <span class="muted">by ' + esc(a.actor) + '</span></span></li>';
  }
  // Clicking a status in the overview opens the voucher list filtered by it.
  $('statusList').addEventListener('click', function (e) {
    var link = e.target.closest('a[data-status]');
    if (link) $('filterStatus').value = link.getAttribute('data-status');
  });

  /* ---------- Vouchers ---------- */
  function loadVouchers() {
    var q = $('vSearch').value.trim(), st = $('filterStatus').value;
    var url = '/api/admin/vouchers?q=' + encodeURIComponent(q) + (st ? '&status=' + encodeURIComponent(st) : '');
    $('voucherRows').innerHTML = SospiriSkel.rows(7, 6);
    return api(SospiriApi.get(url)).then(function (r) {
      $('voucherRows').innerHTML = r.vouchers.length ? r.vouchers.map(function (v) {
        return '<tr class="clickable" data-id="' + v.id + '">' +
          '<td><b>' + esc(v.code || '\u2014') + '</b></td>' +
          '<td>' + badge(v.status) + '</td>' +
          '<td>' + (v.source === 'complimentary' ? 'Complimentary' : 'Purchased') + '</td>' +
          '<td>' + esc(v.recipient_name) + '</td>' +
          '<td class="num">' + esc(money(v.amount_cents)) + '</td>' +
          '<td class="num">' + esc(money(v.balance_cents)) + '</td>' +
          '<td>' + esc(fmtDate(v.expires_at)) + '</td></tr>';
      }).join('') : emptyRow(7, 'No vouchers match.');
    }).catch(function (err) { if (err.status !== 401) $('voucherRows').innerHTML = emptyRow(7, err.message); });
  }
  $('vSearch').addEventListener('input', debounce(loadVouchers, 300));
  $('filterStatus').addEventListener('change', loadVouchers);
  $('voucherRows').addEventListener('click', function (e) {
    var row = e.target.closest('tr[data-id]');
    if (row) location.hash = 'vouchers/' + row.getAttribute('data-id');
  });

  /* ---------- Voucher detail drawer ---------- */
  var openId = null;
  var DRAWER_TEXT = ['dCode', 'dBalance', 'dOf'];
  var drawerVoucher = null; // { id, code, recipient } of the voucher shown in the drawer
  function openDrawer(id) {
    openId = id;
    $('drawer').hidden = false;
    $('drawer').classList.remove('has-error');
    // Skeleton while the voucher loads.
    $('dCode').textContent = 'SOSP-0000-0000';
    $('dStatus').innerHTML = '';
    $('dBalance').textContent = 'SGD 000.00';
    $('dOf').textContent = 'remaining of SGD 000.00';
    $('dProgress').style.width = '0';
    $('dMessage').hidden = true;
    $('dActions').innerHTML = '';
    $('dLinkRow').hidden = true;
    drawerVoucher = null;
    SospiriSkel.on(DRAWER_TEXT);
    $('dFacts').innerHTML = SospiriSkel.facts(8);
    $('dRedemptions').innerHTML = SospiriSkel.rows(4, 2);
    $('dOrders').innerHTML = SospiriSkel.rows(4, 1);
    $('dAudit').innerHTML = SospiriSkel.list(3);
    return api(SospiriApi.get('/api/admin/vouchers/' + id)).then(function (d) {
      if (openId !== id) return;
      SospiriSkel.off(DRAWER_TEXT);
      var v = d.voucher;
      $('dCode').textContent = v.code || 'Pending voucher #' + v.id;
      $('dStatus').innerHTML = badge(v.status);
      $('dBalance').textContent = money(v.balance_cents);
      $('dOf').textContent = 'remaining of ' + money(v.amount_cents);
      $('dProgress').style.width = (v.amount_cents ? Math.round(v.balance_cents / v.amount_cents * 100) : 0) + '%';
      if (v.personal_message) {
        $('dMessage').textContent = '\u201C' + v.personal_message + '\u201D';
        $('dMessage').hidden = false;
      } else {
        $('dMessage').hidden = true;
      }
      var facts = [
        ['Type', v.source === 'complimentary' ? 'Complimentary' : 'Purchased'],
        ['Recipient', v.recipient_name], ['Recipient email', v.recipient_email || '\u2014'],
        ['Buyer', v.buyer_name || '\u2014'], ['Buyer email', v.buyer_email || '\u2014'],
        ['Reason', v.reason || '\u2014'],
        ['Issued', fmt(v.issued_at)], ['Valid until', fmt(v.expires_at)],
        ['Created', fmt(v.created_at)], ['Last updated', fmt(v.updated_at)]
      ];
      $('dFacts').innerHTML = facts.map(function (f) { return '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>'; }).join('');

      var actions = '';
      if (v.status === 'active' || v.status === 'partially_redeemed') {
        actions += '<button type="button" class="small danger" data-act="cancel">Cancel voucher</button>';
      }
      if (v.status === 'active' && v.source === 'purchase' && v.balance_cents === v.amount_cents) {
        actions += '<button type="button" class="small" data-act="refund">Refund</button>';
      }
      $('dActions').innerHTML = actions;
      drawerVoucher = v.code ? { id: v.id, code: v.code, recipient: v.recipient_name } : null;
      $('dLinkRow').hidden = !drawerVoucher;

      $('dRedemptions').innerHTML = d.redemptions.length ? d.redemptions.map(function (r) {
        return '<tr><td>' + esc(fmt(r.created_at)) + '</td><td class="num">' + esc(money(r.amount_cents)) +
          '</td><td class="num">' + esc(money(r.balance_after_cents)) + '</td><td>' + esc(r.staff) + '</td></tr>';
      }).join('') : emptyRow(4, 'No redemptions.');
      $('dOrders').innerHTML = d.orders.length ? d.orders.map(function (o) {
        return '<tr><td>' + esc(fmt(o.created_at)) + '</td><td>' + esc(o.status) + '</td><td>' + esc(o.provider) +
          '</td><td class="num">' + esc(money(o.amount_cents)) + '</td></tr>';
      }).join('') : emptyRow(4, v.source === 'complimentary' ? 'Complimentary: no payment.' : 'No payments.');
      $('dAudit').innerHTML = d.audit.length ? d.audit.map(function (a) {
        return '<li><time>' + esc(fmt(a.created_at)) + '</time><span><b>' + esc(ACTIONS[a.action] || a.action) + '</b> ' +
          '<span class="muted">by ' + esc(a.actor) + '</span><br><span class="muted">' + esc(details(a.details)) + '</span></span></li>';
      }).join('') : '<li class="muted">No history.</li>';
    }).catch(function (err) {
      if (err.status === 401 || openId !== id) return;
      SospiriSkel.off(DRAWER_TEXT);
      // Show only the error: hide balance, actions and the empty tables.
      $('drawer').classList.add('has-error');
      $('dCode').textContent = err.status === 404 ? 'Voucher not available' : 'Could not load voucher';
      $('dStatus').innerHTML = '';
      $('dBalance').textContent = '';
      $('dOf').textContent = '';
      $('dProgress').style.width = '0';
      $('dMessage').hidden = true;
      $('dActions').innerHTML = '';
      $('dFacts').innerHTML = '<dt>Details</dt><dd>' + esc(err.message) +
        (err.message === 'Not found.' ? ' The server may be running an old version: restart it with "npm start".' : '') + '</dd>';
    });
  }
  // Customer link: copy and share it again if the customer lost it.
  $('dLinkBtn').addEventListener('click', function () {
    var dv = drawerVoucher;
    if (!dv) return;
    SospiriLinkShare.open({
      code: dv.code, recipient: dv.recipient,
      fetchLink: function (reissue) {
        return api(SospiriApi.post('/api/admin/vouchers/' + dv.id + '/link', { reissue: reissue }));
      },
      onError: function (err) { return err.status === 401 || err.status === 403; }
    });
  });

  function closeDrawer() {
    openId = null;
    location.hash = shownView === 'vouchers' ? 'vouchers' : shownView;
    $('drawer').hidden = true;
  }
  $('drawerClose').addEventListener('click', closeDrawer);
  $('drawer').addEventListener('click', function (e) { if (e.target === $('drawer')) closeDrawer(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('drawer').hidden) closeDrawer(); });

  // Cancel and refund require a reason, which is stored in the audit log.
  $('dActions').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-act]');
    if (!btn || !openId) return;
    var act = btn.getAttribute('data-act');
    var reason = window.prompt('Reason to ' + act + ' this voucher (recorded in the audit log):');
    if (!reason || !reason.trim()) return;
    if (!window.confirm('Really ' + act + ' this voucher? This cannot be undone.')) return;
    var id = openId;
    SospiriBusy.run(btn, act === 'cancel' ? 'Cancelling\u2026' : 'Refunding\u2026',
      api(SospiriApi.post('/api/admin/vouchers/' + id + '/' + act, { reason: reason.trim() }))).then(function () {
      setText('adminMsg', act === 'cancel' ? 'Voucher cancelled.' : 'Voucher refunded (record only: process the money refund in the payment provider).');
      openDrawer(id);
      load(shownView);
    }).catch(function (err) { if (err.status !== 401) window.alert(err.message); });
  });

  /* ---------- Redemptions ---------- */
  function loadRedemptions() {
    $('redemptionRows').innerHTML = SospiriSkel.rows(6, 6);
    return api(SospiriApi.get('/api/admin/redemptions?q=' + encodeURIComponent($('rSearch').value.trim()))).then(function (r) {
      $('redemptionRows').innerHTML = r.redemptions.length ? r.redemptions.map(function (x) {
        return '<tr><td>' + esc(fmt(x.created_at)) + '</td><td><a href="#vouchers/' + x.voucher_id + '">' + esc(x.code) + '</a></td><td>' +
          esc(x.recipient_name) + '</td><td class="num">' + esc(money(x.amount_cents)) + '</td><td class="num">' +
          esc(money(x.balance_after_cents)) + '</td><td>' + esc(x.staff) + '</td></tr>';
      }).join('') : emptyRow(6, 'No redemptions yet.');
    }).catch(function (err) { if (err.status !== 401) $('redemptionRows').innerHTML = emptyRow(6, err.message); });
  }
  $('rSearch').addEventListener('input', debounce(loadRedemptions, 300));

  /* ---------- Complimentary ---------- */
  $('compForm').addEventListener('submit', function (e) {
    e.preventDefault(); setText('compErr', ''); $('compResult').hidden = true;
    var form = e.target;
    var body = {
      amount: $('cAmount').value,
      recipientName: $('cName').value.trim(),
      recipientEmail: $('cEmail').value.trim(),
      expiresOn: $('cExpires').value,
      reason: $('cReason').value.trim()
    };
    SospiriBusy.run(form.querySelector('button[type=submit]'), 'Issuing voucher\u2026',
      api(SospiriApi.post('/api/admin/vouchers/complimentary', body)), 'Voucher issued').then(function (res) {
      var link = window.location.origin + '/voucher.html?t=' + encodeURIComponent(res.token);
      $('compResult').innerHTML = '<b>Issued ' + esc(res.voucher.code) + ' for ' + esc(money(res.voucher.amount_cents)) + '.</b><br>' +
        (res.emailed ? 'Emailed to the recipient.' : 'No email was sent. Share this link with the recipient:<br>' + esc(link)) +
        '<br><a href="#vouchers/' + res.voucher.id + '">Open voucher details</a>';
      $('compResult').hidden = false;
      form.reset();
    }).catch(function (err) { if (err.status !== 401) setText('compErr', err.message); });
  });

  /* ---------- Settings ---------- */
  var UNIT_DAYS = { days: 1, months: 30, years: 365 };
  var settings = { defaultValidityDays: 365, denominations: [] };
  var selected = [];      // amounts (cents) ticked in the table
  var pending = [];       // amounts (cents) typed in the "Add" box, not yet saved
  var editing = null;     // amount (cents) whose validity is being edited inline

  function amt(c) { return '$' + (c % 100 === 0 ? c / 100 : (c / 100).toFixed(2)); }
  function splitDays(days) {
    if (days % 365 === 0) return { val: days / 365, unit: 'years' };
    if (days % 30 === 0) return { val: days / 30, unit: 'months' };
    return { val: days, unit: 'days' };
  }
  function durationText(days) {
    var s = splitDays(days);
    var word = { days: 'day', months: 'month', years: 'year' }[s.unit];
    return s.val + ' ' + word + (s.val === 1 ? '' : 's');
  }
  function setDuration(valId, unitId, days) {
    var s = splitDays(days);
    $(valId).value = s.val; $(unitId).value = s.unit;
  }
  // Returns the duration in days, or null if the number is not a whole number of at least 1.
  function readDuration(valId, unitId) {
    var n = Number($(valId).value);
    if (!Number.isInteger(n) || n < 1) return null;
    return n * UNIT_DAYS[$(unitId).value];
  }
  function exists(c) { return (settings.denominations || []).some(function (d) { return d.amount_cents === c; }); }

  var OUTDATED = 'The voucher server is running an older version. Restart it (Ctrl+C, then "npm start" in the server folder) and refresh this page.';
  // The generic "Not found." means the server does not know this API yet, i.e. it was not restarted after an update.
  function explain(err) { return err.message === 'Not found.' ? OUTDATED : err.message; }

  function loadSettings() {
    setText('denomErr', '');
    $('denomRows').innerHTML = SospiriSkel.rows(5, 4);
    $('denomPreview').innerHTML = '<span class="sk-pills">' + SospiriSkel.bar('120px') + SospiriSkel.bar('120px') + SospiriSkel.bar('120px') + '</span>';
    $('denomCount').textContent = '0 of 0 on sale';
    SospiriSkel.on(['denomCount']);
    return api(SospiriApi.get('/api/admin/settings')).then(function (s) {
      if (!s || !Array.isArray(s.denominations)) { setText('denomErr', OUTDATED); return; }
      applySettings(s);
      setDuration('defVal', 'defUnit', s.defaultValidityDays);
      if (!$('addVal').value) setDuration('addVal', 'addUnit', s.defaultValidityDays);
      if (!$('bulkVal').value) setDuration('bulkVal', 'bulkUnit', s.defaultValidityDays);
    }).catch(function (err) {
      if (err.status === 401) return;
      setText('denomErr', explain(err));
      $('denomRows').innerHTML = emptyRow(5, 'Could not load amounts.');
      $('denomPreview').innerHTML = '';
    }).then(function () { SospiriSkel.off(['denomCount']); });
  }
  function applySettings(s) {
    if (!s || !Array.isArray(s.denominations)) { setText('denomErr', OUTDATED); return; }
    settings = s;
    var all = s.denominations.map(function (d) { return d.amount_cents; });
    selected = selected.filter(function (c) { return all.indexOf(c) > -1; });
    if (editing !== null && all.indexOf(editing) < 0) editing = null;
    renderDenoms();
    renderChips();
  }

  /* --- Amounts table --- */
  function renderDenoms() {
    var list = settings.denominations;
    var onSale = list.filter(function (d) { return d.active; });
    $('denomCount').textContent = onSale.length + ' of ' + list.length + ' on sale';
    $('denomRows').innerHTML = list.length ? list.map(function (d) {
      var c = d.amount_cents, isSel = selected.indexOf(c) > -1;
      var validity = editing === c
        ? '<div class="row-edit"><input id="editVal" type="number" min="1" step="1" aria-label="Validity length">' +
          '<select id="editUnit" aria-label="Validity unit"><option value="days">Days</option><option value="months">Months</option><option value="years">Years</option></select></div>'
        : esc(durationText(d.validity_days)) + ' <span class="muted">(' + d.validity_days + ' days)</span>';
      var actions = editing === c
        ? '<button type="button" class="small" data-act="save" data-c="' + c + '">Save</button>' +
          '<button type="button" class="small" data-act="cancel-edit">Cancel</button>'
        : '<button type="button" class="small" data-act="edit" data-c="' + c + '">Edit validity</button>' +
          '<button type="button" class="small" data-act="' + (d.active ? 'hide' : 'show') + '" data-c="' + c + '">' + (d.active ? 'Hide' : 'Put on sale') + '</button>' +
          '<button type="button" class="small danger" data-act="remove" data-c="' + c + '">Remove</button>';
      return '<tr' + (isSel ? ' class="is-selected"' : '') + '>' +
        '<td><input type="checkbox" data-sel="' + c + '"' + (isSel ? ' checked' : '') + ' aria-label="Select ' + amt(c) + '"></td>' +
        '<td><b>SGD ' + esc((c / 100).toFixed(2)) + '</b></td>' +
        '<td>' + validity + '</td>' +
        '<td>' + (d.active ? '<span class="badge s-on_sale">On sale</span>' : '<span class="badge s-hidden">Hidden</span>') + '</td>' +
        '<td class="num actions">' + actions + '</td></tr>';
    }).join('') : emptyRow(5, 'No amounts yet. Add one above.');

    if (editing !== null) {
      var row = list.filter(function (d) { return d.amount_cents === editing; })[0];
      if (row) setDuration('editVal', 'editUnit', row.validity_days);
      $('editVal').focus();
    }
    $('denomPreview').innerHTML = onSale.length
      ? onSale.map(function (d) { return '<span class="amount-pill">' + esc(amt(d.amount_cents)) + ' &middot; ' + esc(durationText(d.validity_days)) + '</span>'; }).join('')
      : '<span class="err">Nothing on sale</span>';
    $('selAll').checked = list.length > 0 && selected.length === list.length;
    $('selAll').indeterminate = selected.length > 0 && selected.length < list.length;
    $('bulkBar').hidden = selected.length === 0;
    $('bulkCount').textContent = selected.length + ' selected';
  }

  function denomAction(promise, okMsg, btn, busyLabel) {
    setText('denomErr', '');
    if (btn) promise = SospiriBusy.run(btn, busyLabel || 'Saving\u2026', promise);
    // Resolves to true on success, false on failure (so callers only clear the selection when it worked).
    return api(promise).then(function (s) {
      editing = null;
      applySettings(s);
      setText('adminMsg', okMsg);
      return true;
    }).catch(function (err) {
      if (err.status !== 401) setText('denomErr', explain(err));
      return false;
    });
  }
  function clearSelectionIf(ok) { if (ok) { selected = []; renderDenoms(); } }
  function update(cents, changes, okMsg, btn, busyLabel) {
    var body = Object.assign({ amounts: cents.map(function (c) { return c / 100; }) }, changes);
    return denomAction(SospiriApi.patch('/api/admin/denominations', body), okMsg, btn, busyLabel);
  }
  function remove(cents, btn) {
    var label = cents.length === 1 ? amt(cents[0]) : cents.length + ' amounts';
    if (!window.confirm('Remove ' + label + '? They will no longer be on sale. Vouchers already sold are not affected.')) return;
    denomAction(SospiriApi.post('/api/admin/denominations/remove', { amounts: cents.map(function (c) { return c / 100; }) }),
      'Removed ' + label + '.', btn, 'Removing\u2026').then(clearSelectionIf);
  }

  $('denomRows').addEventListener('change', function (e) {
    var box = e.target.closest('input[data-sel]');
    if (!box) return;
    var c = Number(box.getAttribute('data-sel'));
    selected = box.checked ? selected.concat([c]) : selected.filter(function (x) { return x !== c; });
    renderDenoms();
  });
  $('selAll').addEventListener('change', function () {
    selected = $('selAll').checked ? settings.denominations.map(function (d) { return d.amount_cents; }) : [];
    renderDenoms();
  });
  $('denomRows').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-act]');
    if (!btn || SospiriBusy.isBusy(btn)) return;
    var act = btn.getAttribute('data-act'), c = Number(btn.getAttribute('data-c'));
    if (act === 'edit') { editing = c; renderDenoms(); }
    else if (act === 'cancel-edit') { editing = null; renderDenoms(); }
    else if (act === 'save') {
      var days = readDuration('editVal', 'editUnit');
      if (!days) return setText('denomErr', 'Enter a whole number of at least 1.');
      update([c], { validityDays: days }, amt(c) + ' is now valid for ' + durationText(days) + '.', btn, 'Saving\u2026');
    }
    else if (act === 'hide') update([c], { active: false }, amt(c) + ' is hidden from sale.', btn, 'Hiding\u2026');
    else if (act === 'show') update([c], { active: true }, amt(c) + ' is on sale.', btn, 'Updating\u2026');
    else if (act === 'remove') remove([c], btn);
  });
  $('denomRows').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.id === 'editVal') { e.preventDefault(); $('denomRows').querySelector('[data-act="save"]').click(); }
    if (e.key === 'Escape' && editing !== null) { editing = null; renderDenoms(); }
  });

  /* --- Bulk actions on the selected amounts --- */
  $('bulkValidity').addEventListener('click', function () {
    var days = readDuration('bulkVal', 'bulkUnit');
    if (!days) return setText('denomErr', 'Enter a whole number of at least 1 for the validity.');
    var n = selected.length;
    update(selected.slice(), { validityDays: days }, 'Validity set to ' + durationText(days) + ' for ' + plural(n, 'amount') + '.',
      $('bulkValidity'), 'Saving\u2026').then(clearSelectionIf);
  });
  $('bulkShow').addEventListener('click', function () {
    var n = selected.length;
    update(selected.slice(), { active: true }, plural(n, 'amount') + ' put on sale.', $('bulkShow'), 'Updating\u2026').then(clearSelectionIf);
  });
  $('bulkHide').addEventListener('click', function () {
    var n = selected.length;
    update(selected.slice(), { active: false }, plural(n, 'amount') + ' hidden from sale.', $('bulkHide'), 'Hiding\u2026').then(clearSelectionIf);
  });
  $('bulkRemove').addEventListener('click', function () { remove(selected.slice(), $('bulkRemove')); });

  /* --- Add amounts (chips) --- */
  function renderChips() {
    $('chips').innerHTML = pending.map(function (c) {
      var dup = exists(c);
      return '<span class="chip' + (dup ? ' dup' : '') + '"' + (dup ? ' title="Already exists, will be skipped"' : '') + '>' +
        esc(amt(c)) + '<button type="button" data-c="' + c + '" aria-label="Remove ' + amt(c) + '">&times;</button></span>';
    }).join('');
    var n = pending.filter(function (c) { return !exists(c); }).length;
    $('addBtn').textContent = n > 1 ? 'Add ' + n + ' amounts' : 'Add amount';
  }
  function takeAmounts(text) {
    var bad = [];
    text.split(/[\s,;]+/).filter(Boolean).forEach(function (part) {
      var n = Number(part.replace(/^(sgd|\$)/i, ''));
      var c = Math.round(n * 100);
      if (!isFinite(n) || n <= 0 || n > 5000 || Math.abs(c - n * 100) > 1e-6) { bad.push(part); return; }
      if (pending.indexOf(c) < 0) pending.push(c);
    });
    pending.sort(function (a, b) { return a - b; });
    renderChips();
    setText('addErr', bad.length ? 'Not a valid amount (SGD 0.01 to 5,000): ' + bad.join(', ') : '');
  }
  $('amtInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      if (this.value.trim()) { takeAmounts(this.value); this.value = ''; }
      else if (e.key === 'Enter') $('addForm').requestSubmit();
    } else if (e.key === 'Backspace' && !this.value && pending.length) {
      pending.pop(); renderChips();
    }
  });
  $('amtInput').addEventListener('input', function () {
    // Handles pasted lists such as "75, 120, 300".
    if (/[,;\s]/.test(this.value)) { takeAmounts(this.value); this.value = ''; }
  });
  $('amtInput').addEventListener('blur', function () {
    if (this.value.trim()) { takeAmounts(this.value); this.value = ''; }
  });
  $('chipBox').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-c]');
    if (btn) {
      var c = Number(btn.getAttribute('data-c'));
      pending = pending.filter(function (x) { return x !== c; });
      renderChips();
    }
    $('amtInput').focus();
  });

  $('addForm').addEventListener('submit', function (e) {
    e.preventDefault();
    setText('addErr', '');
    if ($('amtInput').value.trim()) { takeAmounts($('amtInput').value); $('amtInput').value = ''; }
    var fresh = pending.filter(function (c) { return !exists(c); });
    if (!pending.length) return setText('addErr', 'Type at least one amount.');
    if (!fresh.length) return setText('addErr', 'All of these amounts already exist.');
    var days = readDuration('addVal', 'addUnit');
    if (!days) return setText('addErr', 'Enter a whole number of at least 1 for the validity.');
    SospiriBusy.run($('addBtn'), fresh.length > 1 ? 'Adding ' + fresh.length + ' amounts\u2026' : 'Adding\u2026',
      api(SospiriApi.post('/api/admin/denominations', { amounts: fresh.map(function (c) { return c / 100; }), validityDays: days })))
      .then(function (res) {
        pending = [];
        applySettings(res);
        setText('adminMsg', 'Added ' + res.added_cents.map(amt).join(', ') + ' (valid for ' + durationText(days) + ').');
      })
      .catch(function (err) { if (err.status !== 401) setText('addErr', explain(err)); })
      .then(renderChips); // the button label depends on the typed amounts
  });

  /* --- Default validity --- */
  $('defaultForm').addEventListener('submit', function (e) {
    e.preventDefault();
    setText('defErr', '');
    var days = readDuration('defVal', 'defUnit');
    if (!days) return setText('defErr', 'Enter a whole number of at least 1.');
    SospiriBusy.run(e.target.querySelector('button[type=submit]'), 'Saving\u2026',
      api(SospiriApi.put('/api/admin/settings/default-validity', { validityDays: days })), 'Saved')
      .then(function (s) {
        applySettings(s);
        setText('adminMsg', 'Default validity set to ' + durationText(days) + '.');
      })
      .catch(function (err) { if (err.status !== 401) setText('defErr', explain(err)); });
  });

  /* ---------- Audit ---------- */
  function loadAudit() {
    $('auditRows').innerHTML = SospiriSkel.rows(5, 8);
    return api(SospiriApi.get('/api/admin/audit')).then(function (r) {
      $('auditRows').innerHTML = r.entries.length ? r.entries.map(function (a) {
        var voucher = a.voucher_id == null ? '\u2014'
          : '<a href="#vouchers/' + a.voucher_id + '">' + esc(a.code || '#' + a.voucher_id) + '</a>';
        return '<tr><td>' + esc(fmt(a.created_at)) + '</td><td>' + esc(ACTIONS[a.action] || a.action) + '</td><td>' +
          voucher + '</td><td>' + esc(a.actor) + '</td><td class="muted">' + esc(details(a.details)) + '</td></tr>';
      }).join('') : emptyRow(5, 'No entries yet.');
    }).catch(function (err) { if (err.status !== 401) $('auditRows').innerHTML = emptyRow(5, err.message); });
  }
})();
