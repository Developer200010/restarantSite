/* Admin dashboard. The current view and an open voucher live in the URL hash
   (#vouchers, #vouchers/12, #audit ...), so a refresh restores the same screen with fresh data. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  // Status names used by Sospiri's outlets and finance: Issued = unused, Active = partly used, Redeemed = fully used.
  var STATUS = {
    pending_payment: 'Pending payment', active: 'Issued', partially_redeemed: 'Active',
    fully_redeemed: 'Redeemed', expired: 'Expired', cancelled: 'Voided', refunded: 'Refunded'
  };
  var TYPE_LABELS = { purchase: 'Paid', promo: 'Free Promo', complimentary: 'Complimentary' };
  function typeLabel(v) { return v.voucher_type || TYPE_LABELS[v.source] || v.source; }
  var STATUS_ORDER = ['active', 'partially_redeemed', 'fully_redeemed', 'pending_payment', 'expired', 'cancelled', 'refunded'];
  var ACTIONS = {
    checkout_started: 'Checkout started', payment_succeeded: 'Payment succeeded', payment_failed: 'Payment failed',
    voucher_issued: 'Voucher issued', redeemed: 'Redeemed', cancelled: 'Cancelled', refunded: 'Refunded',
    complimentary_created: 'Complimentary voucher issued', promo_issued: 'Free promo voucher issued', promo_type_created: 'Promo type added', promo_type_updated: 'Promo type changed', settings_changed: 'Settings changed',
    amounts_added: 'Amounts added', amounts_updated: 'Amounts updated', amounts_removed: 'Amounts removed',
    default_validity_changed: 'Default validity changed',
    restored: 'Void undone', link_viewed: 'Customer link copied', link_reissued: 'New customer link created',
    amended: 'Voucher amended', exported: 'Report exported', user_created: 'User added', user_updated: 'User changed', user_deleted: 'User deleted',
    redemption_rules_changed: 'Redemption rules changed'
  };
  var ROLE_LABELS = { operations: 'Operations', marketing: 'Marketing', finance: 'Finance', admin: 'Admin' };
  var SYSTEM_ACTORS = { customer: 'Customer (online)', 'payment-provider': 'Payment provider' };
  function roleName(r) { return r ? ROLE_LABELS[r] || r : ''; }
  // "jinu · Marketing" for staff; readable names for system actors (customer, payment provider).
  function whoHtml(name, role) {
    if (!name) return '<span class="muted">\u2014</span>';
    if (SYSTEM_ACTORS[name]) return '<span class="muted">' + esc(SYSTEM_ACTORS[name]) + '</span>';
    return esc(name) + (role ? ' <span class="role-tag">' + esc(roleName(role)) + '</span>' : '');
  }
  var VIEWS = {
    overview: ['Dashboard', 'Overview'],
    vouchers: ['Gift vouchers', 'All vouchers'],
    redemptions: ['Records', 'Redemptions'],
    promo: ['Free Promo', 'Promo vouchers'],
    complimentary: ['Goodwill', 'Complimentary voucher'],
    reports: ['Finance', 'Reports and export'],
    users: ['Access', 'Users and roles'],
    settings: ['Configuration', 'Settings'],
    audit: ['Records', 'Audit log']
  };
  // Button icons, so each action is recognisable at a glance (same set as the staff portal)
  var ICON = {
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/></svg>',
    voidIt: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
    undo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>',
    refund: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 8v8M9.5 10.5c0-1 1-1.5 2.5-1.5s2.5.6 2.5 1.5-1 1.3-2.5 1.5-2.5.6-2.5 1.5 1 1.5 2.5 1.5 2.5-.5 2.5-1.5"/></svg>'
  };
  var me = null;

  /* ---------- Helpers ---------- */
  // POS receipt / check no. with a copy icon (a dash when there is none).
  function receipt(no) {
    return no ? '<span class="copyable">' + esc(no) + SospiriCopy.btn(no, 'receipt no.') + '</span>' : '\u2014';
  }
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
      if (err.status === 401) showLogin('Your session has ended. Please sign in again.');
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
  // Permission checks only hide what the role cannot use; the server enforces every one of them.
  function can(p) { return !!me && (me.permissions || []).indexOf(p) > -1; }
  function viewAllowed(view) {
    var link = document.querySelector('.side-nav a[data-view="' + view + '"]');
    return !!link && can(link.getAttribute('data-perm'));
  }
  function firstView() {
    var names = Object.keys(VIEWS);
    for (var i = 0; i < names.length; i++) if (viewAllowed(names[i])) return names[i];
    return null;
  }
  function start(user) {
    me = user;
    // Operations accounts only redeem: take them to the staff portal (same sign-in session).
    if (!firstView()) {
      me = null;
      location.replace('../staff/redeem.html');
      return;
    }
    document.querySelectorAll('.side-nav a[data-perm]').forEach(function (a) { a.hidden = !can(a.getAttribute('data-perm')); });
    // Overview: the "Recent activity" panel comes from the audit log, so only roles with audit access see it.
    var activityCard = $('activityList').closest('.card');
    activityCard.hidden = !can('audit.view');
    activityCard.parentNode.style.gridTemplateColumns = can('audit.view') ? '' : '1fr';
    SospiriSkel.bootDone();
    document.body.classList.remove('signed-out');
    $('loginPanel').hidden = true;
    $('app').hidden = false;
    $('whoName').textContent = user.fullName || user.username;
    $('whoUser').textContent = '@' + user.username;
    $('whoRole').textContent = (user.roleLabel || user.role) + (user.staffCode ? ' \u00B7 ' + user.staffCode : '');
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
    if (SospiriBusy.isBusy($('logoutBtn'))) return;
    SospiriConfirm.open({ title: 'Sign out?', message: 'You will need to sign in again to use the dashboard.', confirmLabel: 'Sign out' }).then(function (ok) {
      if (!ok) return;
      SospiriBusy.run($('logoutBtn'), 'Signing out\u2026', SospiriApi.post('/api/staff/logout').catch(function () {}))
        .then(function () { showLogin(''); });
    });
  });

  /* ---------- Routing: #view or #vouchers/<id> ---------- */
  function parseHash() {
    var parts = location.hash.replace('#', '').split('/');
    var view = VIEWS[parts[0]] && viewAllowed(parts[0]) ? parts[0] : firstView();
    var id = view === 'vouchers' && /^\d+$/.test(parts[1] || '') ? Number(parts[1]) : null;
    var tabs = allowedTabs(view);
    var tab = tabs ? (tabs.indexOf(parts[1]) > -1 ? parts[1] : tabs[0]) : null;
    return { view: view, id: id, tab: tab };
  }
  // Pages with sub-tabs: #settings/add ... and #complimentary/issue, #complimentary/types.
  var SUBTABS = { settings: ['add', 'amounts', 'rules', 'validity'], promo: ['issue', 'types'] };
  function allowedTabs(view) {
    if (!SUBTABS[view]) return null;
    return SUBTABS[view].filter(function (t) {
      var link = document.querySelector('#view-' + view + ' .subtab[data-tab="' + t + '"]');
      return !link || !link.getAttribute('data-perm') || can(link.getAttribute('data-perm'));
    });
  }
  function showSubTab(view, tab) {
    document.querySelectorAll('#view-' + view + ' [data-panel]').forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== tab; });
    document.querySelectorAll('#view-' + view + ' .subtab').forEach(function (a) {
      var on = a.getAttribute('data-tab') === tab;
      a.hidden = allowedTabs(view).indexOf(a.getAttribute('data-tab')) < 0;
      a.classList.toggle('is-on', on);
      a.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (view === 'settings' && tab === 'add') setTimeout(function () { $('amtInput').focus(); }, 0);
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
      setText('adminMsg', '');
      load(r.view);
    }
    if (r.tab) showSubTab(r.view, r.tab);
    if (r.id) openDrawer(r.id); else $('drawer').hidden = true;
  }
  function load(view) {
    if (view === 'overview') return loadOverview();
    if (view === 'vouchers') return loadVouchers();
    if (view === 'redemptions') return loadRedemptions();
    if (view === 'settings') return loadSettings();
    if (view === 'reports') return loadReport();
    if (view === 'promo') return loadPromoTypes();
    if (view === 'users') return loadUsers();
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
    $('issuerRows').innerHTML = SospiriSkel.rows(6, 3);
    return api(SospiriApi.get('/api/admin/summary')).then(function (s) {
      $('stOutstanding').textContent = money(s.outstanding_cents);
      $('stSold').textContent = money(s.sold.amount_cents);
      $('stSoldCount').textContent = plural(s.sold.count, 'voucher') + ' purchased';
      $('stRedeemed').textContent = money(s.redeemed_cents);
      $('stComp').textContent = plural(s.promo.count, 'free promo') + ' (' + money(s.promo.amount_cents) + ') \u00B7 ' +
        plural(s.complimentary.count, 'complimentary') + ' (' + money(s.complimentary.amount_cents) + ')';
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

      var issuers = s.complimentaryByIssuer || [];
      $('issuerRows').innerHTML = issuers.length ? issuers.map(function (r) {
        return '<tr><td><b>' + esc(r.created_by || 'Unknown') + '</b></td><td>' + esc(roleName(r.created_by_role) || '\u2014') +
          '</td><td>' + esc(r.voucher_type || '') + '</td><td class="num">' + r.count + '</td><td class="num">' + esc(money(r.amount_cents)) + '</td><td>' + esc(fmt(r.last_at)) + '</td></tr>';
      }).join('') : emptyRow(6, 'No free promo or complimentary vouchers issued yet.');
      if (!s.recentActivity) $('activityList').innerHTML = '<li class="muted">The activity log is available to finance and admin.</li>';
      else $('activityList').innerHTML = s.recentActivity.length ? s.recentActivity.map(activityItem).join('')
        : '<li class="muted">No activity yet.</li>';
    }).catch(function (err) {
      if (err.status === 401) return;
      $('statusList').innerHTML = '';
      $('activityList').innerHTML = '<li class="err">' + esc(err.message) + '</li>';
      $('issuerRows').innerHTML = emptyRow(6, err.message);
    }).then(function () { SospiriSkel.off(OVERVIEW_STATS); });
  }
  function activityItem(a) {
    var voucher = a.code ? ' <span class="copyable"><a href="#vouchers/' + a.voucher_id + '">' + esc(a.code) + '</a>' + SospiriCopy.btn(a.code, 'voucher code') + '</span>' : '';
    return '<li><time>' + esc(fmt(a.created_at)) + '</time><span><b>' + esc(ACTIONS[a.action] || a.action) + '</b>' +
      voucher + ' <span class="muted">by</span> ' + whoHtml(a.actor, a.actor_role) + '</span></li>';
  }
  // Clicking a status in the overview opens the voucher list filtered by it.
  $('compIssuersLink').addEventListener('click', function () { $('filterSource').value = ''; $('filterStatus').value = ''; $('vSearch').value = ''; });
  $('statusList').addEventListener('click', function (e) {
    var link = e.target.closest('a[data-status]');
    if (link) $('filterStatus').value = link.getAttribute('data-status');
  });

  /* ---------- Vouchers ---------- */
  function loadVouchers() {
    var q = $('vSearch').value.trim(), st = $('filterStatus').value, src = $('filterSource').value;
    var url = '/api/admin/vouchers?q=' + encodeURIComponent(q) + (st ? '&status=' + encodeURIComponent(st) : '') +
      (src ? '&source=' + encodeURIComponent(src) : '');
    $('voucherRows').innerHTML = SospiriSkel.rows(9, 6);
    return api(SospiriApi.get(url)).then(function (r) {
      $('voucherRows').innerHTML = r.vouchers.length ? r.vouchers.map(function (v) {
        return '<tr class="clickable" data-id="' + v.id + '">' +
          '<td>' + (v.code ? '<span class="copyable"><b>' + esc(v.code) + '</b>' + SospiriCopy.btn(v.code, 'voucher code') + '</span>' : '\u2014') + '</td>' +
          '<td>' + badge(v.status) + '</td>' +
          '<td>' + esc(typeLabel(v)) + '<br><span class="muted small-note">' + esc(v.voucher_name || '') + '</span></td>' +
          '<td>' + (v.source !== 'purchase' ? whoHtml(v.created_by || 'Unknown', v.created_by_role) : whoHtml('customer')) + '</td>' +
          '<td>' + esc(fmt(v.issued_at)) + '</td>' +
          '<td>' + esc(v.recipient_name) + '</td>' +
          '<td class="num">' + esc(money(v.amount_cents)) + '</td>' +
          '<td class="num">' + esc(money(v.balance_cents)) + '</td>' +
          '<td>' + esc(fmtDate(v.expires_at)) + '</td></tr>';
      }).join('') : emptyRow(9, 'No vouchers match.');
    }).catch(function (err) { if (err.status !== 401) $('voucherRows').innerHTML = emptyRow(9, err.message); });
  }
  $('vSearch').addEventListener('input', debounce(loadVouchers, 300));
  $('filterStatus').addEventListener('change', loadVouchers);
  $('filterSource').addEventListener('change', loadVouchers);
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
    $('dCode').textContent = 'GIFT-2026-000000';
    SospiriCopy.set($('dCodeCopy'), '');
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
    $('dRedemptions').innerHTML = SospiriSkel.rows(8, 2);
    $('amendForm').hidden = true;
    $('dOrders').innerHTML = SospiriSkel.rows(4, 1);
    $('dAudit').innerHTML = SospiriSkel.list(3);
    return api(SospiriApi.get('/api/admin/vouchers/' + id)).then(function (d) {
      if (openId !== id) return;
      SospiriSkel.off(DRAWER_TEXT);
      var v = d.voucher;
      $('dCode').textContent = v.code || 'Pending voucher #' + v.id;
      SospiriCopy.set($('dCodeCopy'), v.code, 'voucher code');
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
        ['Voucher name / campaign', v.voucher_name || '\u2014'],
        ['Type', typeLabel(v)],
        ['Min. spend', v.min_spend_cents ? money(v.min_spend_cents) : 'None'],
        ['Recipient', v.recipient_name], ['Recipient email', v.recipient_email || '\u2014'],
        ['Buyer', v.buyer_name || '\u2014'], ['Buyer email', v.buyer_email || '\u2014'],
        ['Reason', v.reason || '\u2014'],
      ].concat(v.status_reason ? [[v.status === 'refunded' ? 'Refund reason' : 'Void reason', v.status_reason]] : []).concat([
        ['Issued by', v.source !== 'purchase'
          ? (v.created_by || 'Unknown') + (v.created_by_role ? ' (' + roleName(v.created_by_role) + ')' : '')
          : 'Customer (online purchase)'],
        ['Issued', fmt(v.issued_at)], ['Valid until', fmt(v.expires_at)],
        ['Created', fmt(v.created_at)], ['Last updated', fmt(v.updated_at)]
      ]);
      $('dFacts').innerHTML = facts.map(function (f) { return '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>'; }).join('');

      var actions = '';
      var usable = v.status === 'active' || v.status === 'partially_redeemed';
      if (can('vouchers.amend') && (usable || v.status === 'expired')) {
        actions += '<button type="button" class="ghost" data-act="amend">' + ICON.edit + 'Amend</button>';
      }
      if (can('vouchers.void') && usable) {
        actions += '<button type="button" class="ghost danger" data-act="cancel">' + ICON.voidIt + 'Void voucher</button>';
      }
      if (can('vouchers.restore') && v.status === 'cancelled') {
        actions += '<button type="button" class="ghost" data-act="restore">' + ICON.undo + 'Undo void</button>';
      }
      if (can('vouchers.refund') && v.status === 'active' && v.source === 'purchase' && v.balance_cents === v.amount_cents) {
        actions += '<button type="button" class="ghost danger" data-act="refund">' + ICON.refund + 'Refund</button>';
      }
      $('dActions').innerHTML = actions;
      fillAmend(v);
      drawerVoucher = v.code ? { id: v.id, code: v.code, recipient: v.recipient_name } : null;
      $('dLinkRow').hidden = !drawerVoucher || !can('vouchers.link');

      $('dRedemptions').innerHTML = d.redemptions.length ? d.redemptions.map(function (r) {
        return '<tr><td>' + esc(fmt(r.created_at)) + '</td><td class="num">' + esc(money(r.amount_cents)) +
          '</td><td class="num">' + esc(money(r.balance_after_cents)) + '</td><td>' + receipt(r.bill_number) +
          '</td><td class="num">' + billAmt(r) + '</td><td>' + photoLink(r.bill_photo_id) + '</td><td>' + esc(r.redeemed_by || r.staff) +
          '</td><td class="wrap">' + esc(r.remarks || '') + '</td></tr>';
      }).join('') : emptyRow(8, 'No redemptions.');
      $('dOrders').innerHTML = d.orders.length ? d.orders.map(function (o) {
        return '<tr><td>' + esc(fmt(o.created_at)) + '</td><td>' + esc(o.status) + '</td><td>' + esc(o.provider) +
          '</td><td class="num">' + esc(money(o.amount_cents)) + '</td></tr>';
      }).join('') : emptyRow(4, v.source !== 'purchase' ? typeLabel(v) + ': no payment.' : 'No payments.');
      $('dAudit').innerHTML = d.audit.length ? d.audit.map(function (a) {
        return '<li><time>' + esc(fmt(a.created_at)) + '</time><span><b>' + esc(ACTIONS[a.action] || a.action) + '</b> ' +
          '<span class="muted">by</span> ' + whoHtml(a.actor, a.actor_role) + '<br><span class="muted">' + esc(details(a.details)) + '</span></span></li>';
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
      $('amendForm').hidden = true;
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

  // Void, refund and undo-void require a reason, which is stored in the audit log.
  // The void/refund reason is also shown to the customer on their voucher page.
  var VOUCHER_ACTS = {
    cancel: { title: 'Void this voucher?', sure: 'The customer will no longer be able to use it.',
      label: 'Reason (shown to the customer on their voucher)', placeholder: 'e.g. Issued in error',
      confirm: 'Void voucher', danger: true, busy: 'Voiding\u2026', done: 'Voucher voided.' },
    refund: { title: 'Refund this voucher?', sure: 'This cannot be undone. Process the money refund in the payment provider.',
      label: 'Reason (shown to the customer on their voucher)', placeholder: 'e.g. Customer request',
      confirm: 'Refund', danger: true, busy: 'Refunding\u2026',
      done: 'Voucher refunded (record only: process the money refund in the payment provider).' },
    restore: { title: 'Undo the void?', sure: 'The voucher becomes usable again with its remaining balance.',
      label: 'Reason (recorded in the audit log)', placeholder: 'e.g. Voided by mistake',
      confirm: 'Undo void', danger: false, busy: 'Restoring\u2026', done: 'Void undone: the voucher is usable again.' }
  };
  $('dActions').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-act]');
    if (!btn || !openId) return;
    var act = btn.getAttribute('data-act');
    if (act === 'amend') { $('amendForm').hidden = false; $('aReason').focus(); return; }
    var cfg = VOUCHER_ACTS[act];
    if (!cfg) return;
    var id = openId;
    SospiriConfirm.prompt({
      title: cfg.title, message: cfg.sure, label: cfg.label, placeholder: cfg.placeholder, multiline: true,
      requiredMessage: 'Please enter a reason.', confirmLabel: cfg.confirm, danger: cfg.danger
    }).then(function (reason) {
      if (reason == null) return;
      SospiriBusy.run(btn, cfg.busy,
        api(SospiriApi.post('/api/admin/vouchers/' + id + '/' + act, { reason: reason }))).then(function () {
        setText('adminMsg', cfg.done);
        openDrawer(id);
        load(shownView);
      }).catch(function (err) {
        if (err.status !== 401) SospiriConfirm.alert({ title: 'Could not complete this action', message: err.message });
      });
    });
  });

  /* ---------- Redemptions ---------- */
  function loadRedemptions() {
    $('redemptionRows').innerHTML = SospiriSkel.rows(10, 6);
    return api(SospiriApi.get('/api/admin/redemptions?q=' + encodeURIComponent($('rSearch').value.trim()))).then(function (r) {
      $('redemptionRows').innerHTML = r.redemptions.length ? r.redemptions.map(function (x) {
        return '<tr><td>' + esc(fmt(x.created_at)) + '</td><td><span class="copyable"><a href="#vouchers/' + x.voucher_id + '">' + esc(x.code) + '</a>' + SospiriCopy.btn(x.code, 'voucher code') + '</span></td><td>' +
          esc(x.recipient_name) + '</td><td class="num">' + esc(money(x.amount_cents)) + '</td><td class="num">' +
          esc(money(x.balance_after_cents)) + '</td><td>' + receipt(x.bill_number) + '</td><td class="num">' + billAmt(x) +
          '</td><td>' + photoLink(x.bill_photo_id) + '</td><td>' + esc(x.redeemed_by || x.staff) + '</td><td>' + esc(x.remarks || '') + '</td></tr>';
      }).join('') : emptyRow(10, 'No redemptions yet.');
    }).catch(function (err) { if (err.status !== 401) $('redemptionRows').innerHTML = emptyRow(10, err.message); });
  }
  $('rSearch').addEventListener('input', debounce(loadRedemptions, 300));

  /* ---------- Promo vouchers: promo types and issuing ---------- */
  var promoTypes = [];
  var editingType = null; // id of the promo type being edited in the form
  function promoTypeById(id) { return promoTypes.filter(function (t) { return t.id === id; })[0] || null; }
  function loadPromoTypes() {
    $('ptRows').innerHTML = SospiriSkel.rows(7, 3);
    return api(SospiriApi.get('/api/admin/promo-types')).then(function (r) {
      promoTypes = r.promoTypes;
      renderPromoTypes();
    }).catch(function (err) {
      if (err.status === 401) return;
      setText('compErr', err.message);
      $('ptRows').innerHTML = emptyRow(7, err.message);
    });
  }
  function renderPromoTypes() {
    var active = promoTypes.filter(function (t) { return t.active; });
    var keep = $('cType').value;
    $('cType').innerHTML = '<option value="">Choose a promo type\u2026</option>' + active.map(function (t) {
      return '<option value="' + t.id + '">' + esc(t.name) + ' (' + esc(money(t.value_cents)) + ')</option>';
    }).join('');
    if (keep && promoTypeById(Number(keep)) && promoTypeById(Number(keep)).active) $('cType').value = keep;
    $('noTypes').hidden = active.length > 0;
    $('compForm').hidden = active.length === 0;
    showTypeInfo();
    $('tabCountTypes').textContent = promoTypes.length || '';
    $('ptRows').innerHTML = promoTypes.length ? promoTypes.map(function (t) {
      return '<tr><td><b>' + esc(t.name) + '</b></td><td><code>' + esc(t.prefix) + '</code></td>' +
        '<td class="num">' + esc(money(t.value_cents)) + '</td><td class="num">' + (t.min_spend_cents ? esc(money(t.min_spend_cents)) : '<span class="muted">None</span>') + '</td>' +
        '<td>' + esc(durationText(t.validity_days)) + '</td>' +
        '<td>' + (t.active ? '<span class="badge s-on_sale">On</span>' : '<span class="badge s-hidden">Off</span>') + '</td>' +
        '<td class="num actions"><button type="button" class="small" data-pt="edit" data-id="' + t.id + '">Edit</button>' +
        '<button type="button" class="small' + (t.active ? ' danger' : '') + '" data-pt="' + (t.active ? 'off' : 'on') + '" data-id="' + t.id + '">' +
        (t.active ? 'Switch off' : 'Switch on') + '</button></td></tr>';
    }).join('') : emptyRow(7, 'No promo types yet. Add the first one above.');
  }
  // Shows the chosen promo type's rules and fills in its face value.
  function showTypeInfo() {
    var t = promoTypeById(Number($('cType').value));
    $('cTypeInfo').hidden = !t;
    if (!t) return;
    $('cTypeInfo').textContent = 'Face value ' + money(t.value_cents) + ' \u00B7 Min. spend ' + (t.min_spend_cents ? money(t.min_spend_cents) : 'none') +
      ' \u00B7 Valid for ' + durationText(t.validity_days) + ' \u00B7 Codes start with ' + t.prefix + '-';
  }
  $('cType').addEventListener('change', function () {
    var t = promoTypeById(Number(this.value));
    $('cAmount').value = t ? (t.value_cents / 100).toFixed(2) : '';
    showTypeInfo();
  });

  function resetTypeForm() {
    editingType = null;
    $('ptForm').reset();
    $('ptPrefix').disabled = false;
    $('ptTitle').textContent = 'Add a promo type';
    $('ptSubmit').innerHTML = ICON.plus + 'Add promo type';
    $('ptCancel').hidden = true;
    setText('ptErr', '');
  }
  $('ptCancel').addEventListener('click', resetTypeForm);
  $('ptForm').addEventListener('submit', function (e) {
    e.preventDefault();
    setText('ptErr', '');
    var days = readDuration('ptVal', 'ptUnit');
    if (!days) return setText('ptErr', 'Enter a whole number of at least 1 for the validity.');
    var body = { name: $('ptName').value.trim(), value: $('ptValue').value, minSpend: $('ptMin').value || 0, validityDays: days };
    var req;
    if (editingType) req = SospiriApi.patch('/api/admin/promo-types/' + editingType, body);
    else { body.prefix = $('ptPrefix').value.trim(); req = SospiriApi.post('/api/admin/promo-types', body); }
    var wasEdit = !!editingType;
    SospiriBusy.run($('ptSubmit'), 'Saving\u2026', api(req), 'Saved').then(function (r) {
      setText('adminMsg', (wasEdit ? 'Updated ' : 'Added ') + r.promoType.name + '.');
      resetTypeForm();
      return loadPromoTypes();
    }).catch(function (err) { if (err.status !== 401) setText('ptErr', err.message); });
  });
  $('ptRows').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-pt]');
    if (!btn || SospiriBusy.isBusy(btn)) return;
    var t = promoTypeById(Number(btn.getAttribute('data-id')));
    if (!t) return;
    var act = btn.getAttribute('data-pt');
    if (act === 'edit') {
      editingType = t.id;
      $('ptName').value = t.name;
      $('ptPrefix').value = t.prefix; $('ptPrefix').disabled = true; // prefix is part of issued codes
      $('ptValue').value = (t.value_cents / 100).toFixed(2);
      $('ptMin').value = (t.min_spend_cents / 100).toFixed(2);
      setDuration('ptVal', 'ptUnit', t.validity_days);
      $('ptTitle').textContent = 'Edit ' + t.name;
      $('ptSubmit').innerHTML = ICON.check + 'Save changes';
      $('ptCancel').hidden = false;
      $('ptName').focus();
      return;
    }
    var on = act === 'on';
    SospiriBusy.run(btn, on ? 'Switching on\u2026' : 'Switching off\u2026',
      api(SospiriApi.patch('/api/admin/promo-types/' + t.id, { active: on }))).then(function () {
      setText('adminMsg', t.name + (on ? ' can be issued again.' : ' is switched off: it can no longer be issued. Vouchers already issued still work.'));
      return loadPromoTypes();
    }).catch(function (err) { if (err.status !== 401) setText('ptErr', err.message); });
  });

  $('compForm').addEventListener('submit', function (e) {
    e.preventDefault(); setText('compErr', ''); $('compResult').hidden = true;
    var form = e.target;
    if (!$('cType').value) return setText('compErr', 'Choose a promo type.');
    var body = {
      promoTypeId: Number($('cType').value),
      amount: $('cAmount').value,
      recipientName: $('cName').value.trim(),
      recipientEmail: $('cEmail').value.trim(),
      expiresOn: $('cExpires').value,
      reason: $('cReason').value.trim()
    };
    SospiriBusy.run(form.querySelector('button[type=submit]'), 'Issuing voucher\u2026',
      api(SospiriApi.post('/api/admin/vouchers/promo', body)), 'Voucher issued').then(function (res) {
      var link = window.location.origin + '/voucher.html?t=' + encodeURIComponent(res.token);
      $('compResult').innerHTML = '<b>Issued ' + esc(res.voucher.code) + SospiriCopy.btn(res.voucher.code, 'voucher code') + ': ' + esc(res.voucher.voucher_name) + ', ' + esc(money(res.voucher.amount_cents)) +
        (res.voucher.min_spend_cents ? ' (min. spend ' + esc(money(res.voucher.min_spend_cents)) + ')' : '') + '.</b><br>' +
        (res.emailed ? 'Emailed to the recipient.' : 'No email was sent. Share this link with the recipient:<br>' + esc(link)) +
        '<br><a href="#vouchers/' + res.voucher.id + '">Open voucher details</a>';
      $('compResult').hidden = false;
      form.reset();
      showTypeInfo();
    }).catch(function (err) { if (err.status !== 401) setText('compErr', err.message); });
  });

  /* ---------- Complimentary (goodwill) vouchers ---------- */
  $('gForm').addEventListener('submit', function (e) {
    e.preventDefault(); setText('gErr', ''); $('gResult').hidden = true;
    var form = e.target;
    var body = {
      amount: $('gAmount').value,
      recipientName: $('gName').value.trim(),
      recipientEmail: $('gEmail').value.trim(),
      voucherName: $('gVoucherName').value.trim(),
      expiresOn: $('gExpires').value,
      reason: $('gReason').value.trim()
    };
    if (!(Number(body.amount) > 0)) return setText('gErr', 'Enter the voucher value in SGD.');
    if (!body.recipientName) return setText('gErr', 'Enter the guest name.');
    if (!body.reason) return setText('gErr', 'Enter the reason for this complimentary voucher.');
    SospiriBusy.run(form.querySelector('button[type=submit]'), 'Issuing voucher\u2026',
      api(SospiriApi.post('/api/admin/vouchers/complimentary', body)), 'Voucher issued').then(function (res) {
      var link = window.location.origin + '/voucher.html?t=' + encodeURIComponent(res.token);
      $('gResult').innerHTML = '<b>Issued ' + esc(res.voucher.code) + SospiriCopy.btn(res.voucher.code, 'voucher code') + ': ' + esc(res.voucher.voucher_name) + ', ' + esc(money(res.voucher.amount_cents)) + '.</b><br>' +
        (res.emailed ? 'Emailed to the guest.' : 'No email was sent. Share this link with the guest:<br>' + esc(link)) +
        '<br><a href="#vouchers/' + res.voucher.id + '">Open voucher details</a>';
      $('gResult').hidden = false;
      form.reset();
    }).catch(function (err) { if (err.status !== 401) setText('gErr', err.message); });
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
      $('ruleBillPhoto').checked = !!(s.redemptionRules && s.redemptionRules.requireBillPhoto);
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
    $('tabCountAmounts').textContent = list.length;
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
    SospiriConfirm.open({
      title: 'Remove ' + label + '?', message: 'They will no longer be on sale. Vouchers already sold are not affected.',
      confirmLabel: 'Remove', danger: true
    }).then(function (ok) {
      if (!ok) return;
      denomAction(SospiriApi.post('/api/admin/denominations/remove', { amounts: cents.map(function (c) { return c / 100; }) }),
        'Removed ' + label + '.', btn, 'Removing\u2026').then(clearSelectionIf);
    });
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
    $('addBtn').innerHTML = ICON.plus + (n > 1 ? 'Add ' + n + ' amounts' : 'Add amount');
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
        location.hash = 'settings/amounts'; // show the new amounts in the list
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

  function billAmt(r) { return r.bill_amount_cents == null ? '<span class="muted">\u2014</span>' : esc(money(r.bill_amount_cents)); }

  /* ---------- Bill photos ---------- */
  function photoLink(id) {
    return id ? '<a class="photo-link" href="/api/admin/bill-photos/' + encodeURIComponent(id) + '" target="_blank" rel="noopener">View photo</a>'
      : '<span class="muted">\u2014</span>';
  }

  /* ---------- Amend (expiry date, recipient) ---------- */
  function sgtDate(iso) { return iso ? new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 10) : ''; }
  var amendOriginal = null;
  function fillAmend(v) {
    amendOriginal = { expiresOn: sgtDate(v.expires_at), recipientName: v.recipient_name || '', recipientEmail: v.recipient_email || '' };
    $('aExpires').value = amendOriginal.expiresOn;
    $('aExpires').min = sgtDate(new Date(Date.now() + 86400000).toISOString());
    $('aName').value = amendOriginal.recipientName;
    $('aEmail').value = amendOriginal.recipientEmail;
    $('aReason').value = '';
    setText('amendErr', '');
  }
  $('amendCancel').addEventListener('click', function () { $('amendForm').hidden = true; });
  $('amendForm').addEventListener('submit', function (e) {
    e.preventDefault();
    setText('amendErr', '');
    var body = { reason: $('aReason').value.trim() };
    if ($('aExpires').value !== amendOriginal.expiresOn) body.expiresOn = $('aExpires').value;
    if ($('aName').value.trim() !== amendOriginal.recipientName) body.recipientName = $('aName').value.trim();
    if ($('aEmail').value.trim() !== amendOriginal.recipientEmail) body.recipientEmail = $('aEmail').value.trim();
    if (Object.keys(body).length === 1) return setText('amendErr', 'Change at least one field.');
    if (!body.reason) return setText('amendErr', 'Enter a reason.');
    var id = openId;
    SospiriBusy.run(e.target.querySelector('button[type=submit]'), 'Saving\u2026',
      api(SospiriApi.post('/api/admin/vouchers/' + id + '/amend', body)), 'Saved').then(function () {
      setText('adminMsg', 'Voucher amended.');
      openDrawer(id);
      load(shownView);
    }).catch(function (err) { if (err.status !== 401) setText('amendErr', err.message); });
  });

  /* ---------- Redemption rules ---------- */
  $('ruleBillPhoto').addEventListener('change', function () {
    var box = this, on = box.checked;
    setText('ruleErr', '');
    box.disabled = true;
    api(SospiriApi.put('/api/admin/settings/redemption-rules', { requireBillPhoto: on })).then(function () {
      setText('adminMsg', on ? 'A bill photo is now required for every redemption.' : 'The bill photo is now optional.');
    }).catch(function (err) {
      box.checked = !on;
      if (err.status !== 401) setText('ruleErr', err.message);
    }).then(function () { box.disabled = false; });
  });

  /* ---------- Reports and CSV export ---------- */
  function sgtToday() { return sgtDate(new Date().toISOString()); }
  function setPreset(name) {
    var t = sgtToday(), y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7));
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var lastDay = function (yy, mm) { return new Date(Date.UTC(yy, mm, 0)).getUTCDate(); };
    var from = t, to = t;
    if (name === 'this-month') from = t.slice(0, 8) + '01';
    if (name === 'last-month') {
      var ly = m === 1 ? y - 1 : y, lm = m === 1 ? 12 : m - 1;
      from = ly + '-' + pad(lm) + '-01'; to = ly + '-' + pad(lm) + '-' + pad(lastDay(ly, lm));
    }
    if (name === 'this-year') from = y + '-01-01';
    $('repFrom').value = from; $('repTo').value = to;
  }
  function reportQuery() {
    var from = $('repFrom').value, to = $('repTo').value;
    if (!from || !to) { setText('repErr', 'Choose a start and end date.'); return null; }
    if (from > to) { setText('repErr', 'The end date must be on or after the start date.'); return null; }
    setText('repErr', '');
    return 'from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to);
  }
  var REPORT_STATS = ['rpSold', 'rpSoldCount', 'rpPromo', 'rpPromoCount', 'rpComp', 'rpCompCount', 'rpRedeemed', 'rpRedeemedCount', 'rpVoid', 'rpNoBill'];
  function loadReport() {
    if (!$('repFrom').value || !$('repTo').value) setPreset('this-month');
    var q = reportQuery();
    if (!q) return Promise.resolve();
    SospiriSkel.on(REPORT_STATS);
    return api(SospiriApi.get('/api/admin/reports/summary?' + q)).then(function (r) {
      $('rpSold').textContent = money(r.purchased.amount_cents);
      $('rpSoldCount').textContent = plural(r.purchased.count, 'voucher');
      $('rpPromo').textContent = money(r.promo.amount_cents);
      $('rpPromoCount').textContent = plural(r.promo.count, 'voucher');
      $('rpComp').textContent = money(r.complimentary.amount_cents);
      $('rpCompCount').textContent = plural(r.complimentary.count, 'voucher');
      $('rpRedeemed').textContent = money(r.redeemed.amount_cents);
      $('rpRedeemedCount').textContent = plural(r.redeemed.count, 'redemption');
      $('rpVoid').textContent = r.cancelled + ' / ' + r.refunded;
      $('rpNoBill').textContent = r.withoutBill ? plural(r.withoutBill, 'redemption') + ' without a bill number' : 'All redemptions have a bill number';
    }).catch(function (err) { if (err.status !== 401) setText('repErr', err.message); })
      .then(function () { SospiriSkel.off(REPORT_STATS); });
  }
  $('repFrom').addEventListener('change', loadReport);
  $('repTo').addEventListener('change', loadReport);
  document.querySelector('#view-reports .presets').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-preset]');
    if (b) { setPreset(b.getAttribute('data-preset')); loadReport(); }
  });
  // Downloads through fetch so an error (e.g. signed out) is shown on the page instead of a blank file.
  function download(btn, kind, ext) {
    ext = ext === 'xlsx' ? 'xlsx' : 'csv';
    var q = reportQuery();
    if (!q || SospiriBusy.isBusy(btn)) return;
    if (kind === 'vouchers' && $('repStatus').value) q += '&status=' + encodeURIComponent($('repStatus').value);
    var name = 'sospiri-' + kind + '_' + $('repFrom').value + '_to_' + $('repTo').value + '.' + ext;
    var req = fetch('/api/admin/export/' + kind + '.' + ext + '?' + q, { credentials: 'same-origin' }).then(function (res) {
      if (res.ok) return res.blob();
      return res.json().catch(function () { return {}; }).then(function (d) {
        var err = new Error(d.error || 'Export failed (' + res.status + ').');
        err.status = res.status;
        throw err;
      });
    });
    SospiriBusy.run(btn, 'Preparing file\u2026', api(req), 'Downloaded').then(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    }).catch(function (err) { if (err.status !== 401) setText('repErr', err.message); });
  }
  document.querySelector('#view-reports .downloads').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-kind]');
    if (b) download(b, b.getAttribute('data-kind'), b.getAttribute('data-ext'));
  });

  /* ---------- Users and roles ---------- */
  function roleSelect(u) {
    return '<select class="role-select" data-role-for="' + u.id + '" aria-label="Role for ' + esc(u.username) + '">' +
      Object.keys(ROLE_LABELS).map(function (r) {
        return '<option value="' + r + '"' + (r === u.role ? ' selected' : '') + '>' + ROLE_LABELS[r] + '</option>';
      }).join('') + '</select>';
  }
  function loadUsers() {
    $('userRows').innerHTML = SospiriSkel.rows(7, 4);
    return api(SospiriApi.get('/api/admin/users')).then(function (r) {
      $('userRows').innerHTML = r.users.length ? r.users.map(function (u) {
        var self = me && u.username === me.username;
        return '<tr data-user="' + u.id + '" data-name="' + esc(u.username) + '" data-full="' + esc(u.full_name) + '"><td><code>' + esc(u.staff_code) + '</code></td>' +
          '<td>' + (u.full_name ? esc(u.full_name) : '<span class="muted">\u2014</span>') + '</td>' +
          '<td><b>' + esc(u.username) + '</b>' + (self ? ' <span class="muted">(you)</span>' : '') +
          '</td><td>' + (self ? esc(ROLE_LABELS[u.role] || u.role) : roleSelect(u)) +
          '</td><td>' + (u.active ? '<span class="badge s-active">Active</span>' : '<span class="badge s-disabled">Disabled</span>') +
          '</td><td>' + esc(fmtDate(u.created_at)) + '</td><td class="num actions">' +
          '<button type="button" class="small" data-uact="name">Edit name</button>' +
          '<button type="button" class="small" data-uact="password">Reset password</button>' +
          (self ? '' : '<button type="button" class="small' + (u.active ? ' danger' : '') + '" data-uact="' + (u.active ? 'disable' : 'enable') + '">' +
            (u.active ? 'Disable' : 'Enable') + '</button>' +
            '<button type="button" class="small danger" data-uact="delete">Delete</button>') + '</td></tr>';
      }).join('') : emptyRow(7, 'No users yet.');
    }).catch(function (err) { if (err.status !== 401) $('userRows').innerHTML = emptyRow(7, err.message); });
  }
  function updateUser(id, body, okMsg, btn) {
    setText('userErr', '');
    var p = api(SospiriApi.patch('/api/admin/users/' + id, body));
    if (btn) p = SospiriBusy.run(btn, 'Saving\u2026', p);
    return p.then(function () { setText('adminMsg', okMsg); return loadUsers(); })
      .catch(function (err) { if (err.status !== 401) setText('userErr', err.message); loadUsers(); });
  }
  $('userRows').addEventListener('change', function (e) {
    var sel = e.target.closest('select[data-role-for]');
    if (!sel) return;
    var name = sel.closest('tr').getAttribute('data-name');
    var role = sel.value;
    SospiriConfirm.open({
      title: 'Change ' + name + ' to ' + ROLE_LABELS[role] + '?', message: 'This applies immediately to what they can see and do.',
      confirmLabel: 'Change role'
    }).then(function (ok) {
      if (!ok) { loadUsers(); return; }
      updateUser(Number(sel.getAttribute('data-role-for')), { role: role }, name + ' is now ' + ROLE_LABELS[role] + '.');
    });
  });
  $('userRows').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-uact]');
    if (!btn || SospiriBusy.isBusy(btn)) return;
    var row = btn.closest('tr'), id = Number(row.getAttribute('data-user')), name = row.getAttribute('data-name');
    var act = btn.getAttribute('data-uact');
    if (act === 'name') {
      SospiriConfirm.prompt({
        title: 'Full name for ' + name, message: 'Shown as "Redeemed by" in records and exports.',
        label: 'Full name', value: row.getAttribute('data-full') || '', placeholder: 'e.g. Alex Tan',
        maxLength: 60, required: false, confirmLabel: 'Save name'
      }).then(function (full) {
        if (full == null) return;
        updateUser(id, { fullName: full }, 'Name saved for ' + name + '.', btn);
      });
      return;
    }
    if (act === 'password') {
      SospiriConfirm.prompt({
        title: 'Reset password for ' + name, message: 'They are signed out everywhere. Share the new password with them privately.',
        label: 'New password (at least 10 characters)', minLength: 10, maxLength: 200,
        requiredMessage: 'Enter a new password.', confirmLabel: 'Reset password'
      }).then(function (pw) {
        if (pw == null) return;
        updateUser(id, { password: pw }, 'Password reset for ' + name + '. They have been signed out.', btn);
      });
      return;
    }
    if (act === 'delete') {
      SospiriConfirm.prompt({
        title: 'Delete ' + name + '?',
        message: 'They are signed out at once and can never sign in again. Their past redemptions and audit history are kept. ' +
          'This cannot be undone. To block someone for a while, use Disable instead.',
        label: 'Type ' + name + ' to confirm', placeholder: name, required: true,
        requiredMessage: 'Type the username to confirm.', confirmLabel: 'Delete user', danger: true
      }).then(function (typed) {
        if (typed == null) return;
        if (typed.trim().toLowerCase() !== name) { setText('userErr', 'The username did not match. ' + name + ' was not deleted.'); return; }
        setText('userErr', '');
        SospiriBusy.run(btn, 'Deleting\u2026', api(SospiriApi.del('/api/admin/users/' + id)))
          .then(function () { setText('adminMsg', name + ' has been deleted.'); return loadUsers(); })
          .catch(function (err) { if (err.status !== 401) setText('userErr', err.message); });
      });
      return;
    }
    var on = act === 'enable';
    (on ? Promise.resolve(true) : SospiriConfirm.open({
      title: 'Disable ' + name + '?', message: 'They are signed out at once and cannot sign in until enabled again.',
      confirmLabel: 'Disable', danger: true
    })).then(function (ok) {
      if (ok) updateUser(id, { active: on }, name + (on ? ' can sign in again.' : ' is disabled.'), btn);
    });
  });
  $('userForm').addEventListener('submit', function (e) {
    e.preventDefault();
    setText('userErr', '');
    var body = { fullName: $('uFull').value.trim(), username: $('uName').value.trim(), role: $('uRole').value, password: $('uPass').value };
    if (!body.username) return setText('userErr', 'Enter a username.');
    if (body.password.length < 10) return setText('userErr', 'Password must be at least 10 characters.');
    SospiriBusy.run(e.target.querySelector('button[type=submit]'), 'Adding\u2026', api(SospiriApi.post('/api/admin/users', body)), 'Added')
      .then(function (r) {
        setText('adminMsg', 'Added ' + r.user.username + ' (' + ROLE_LABELS[r.user.role] + '). Share the password with them privately.');
        e.target.reset();
        loadUsers();
      }).catch(function (err) { if (err.status !== 401) setText('userErr', err.message); });
  });

  /* ---------- Audit ---------- */
  function loadAudit() {
    $('auditRows').innerHTML = SospiriSkel.rows(6, 8);
    return api(SospiriApi.get('/api/admin/audit?q=' + encodeURIComponent($('auditSearch').value.trim()))).then(function (r) {
      $('auditRows').innerHTML = r.entries.length ? r.entries.map(function (a) {
        var voucher = a.voucher_id == null ? '\u2014'
          : '<a href="#vouchers/' + a.voucher_id + '">' + esc(a.code || '#' + a.voucher_id) + '</a>';
        return '<tr><td>' + esc(fmt(a.created_at)) + '</td><td>' + esc(ACTIONS[a.action] || a.action) + '</td><td>' +
          voucher + '</td><td>' + whoHtml(a.actor) + '</td><td>' + esc(SYSTEM_ACTORS[a.actor] ? 'System' : roleName(a.actor_role) || '\u2014') +
          '</td><td class="muted">' + esc(details(a.details)) + '</td></tr>';
      }).join('') : emptyRow(6, $('auditSearch').value.trim() ? 'No entries match.' : 'No entries yet.');
    }).catch(function (err) { if (err.status !== 401) $('auditRows').innerHTML = emptyRow(6, err.message); });
  }
  $('auditSearch').addEventListener('input', debounce(loadAudit, 300));
})();
