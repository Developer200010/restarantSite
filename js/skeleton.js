/*
 * Skeleton placeholders for the staff and admin dashboards.
 * While data loads from the server, tables, lists and numbers show shimmering
 * placeholders shaped like the real content, then the real data replaces them.
 */
(function () {
  'use strict';
  var WIDTHS = ['72%', '55%', '86%', '62%', '44%', '78%', '50%'];

  function bar(width, height) {
    return '<span class="sk" style="width:' + width + (height ? ';height:' + height : '') + '"></span>';
  }

  // Table rows: n rows of cols cells.
  function rows(cols, n) {
    var out = '';
    for (var i = 0; i < n; i++) {
      out += '<tr class="sk-row" aria-hidden="true">';
      for (var j = 0; j < cols; j++) out += '<td>' + bar(WIDTHS[(i + j) % WIDTHS.length]) + '</td>';
      out += '</tr>';
    }
    return out;
  }

  // Activity / timeline list items (time + text).
  function list(n) {
    var out = '';
    for (var i = 0; i < n; i++) {
      out += '<li class="sk-item" aria-hidden="true"><time>' + bar('86px') + '</time><span>' +
        bar(WIDTHS[i % WIDTHS.length]) + '</span></li>';
    }
    return out;
  }

  // Status breakdown rows (badge + bar + count).
  function statusRows(n) {
    var out = '';
    for (var i = 0; i < n; i++) {
      out += '<li class="sk-item" aria-hidden="true">' + bar('112px', '20px') +
        '<span class="bar"></span><b>' + bar('18px') + '</b></li>';
    }
    return out;
  }

  // Label / value pairs for a <dl class="facts">.
  function facts(n) {
    var out = '';
    for (var i = 0; i < n; i++) {
      out += '<dt>' + bar('90px') + '</dt><dd>' + bar(WIDTHS[i % WIDTHS.length]) + '</dd>';
    }
    return out;
  }

  // Turn existing text elements (numbers, codes) into placeholders and back.
  function each(ids, fn) {
    ids.forEach(function (id) { var el = document.getElementById(id); if (el) fn(el); });
  }
  function on(ids) { each(ids, function (el) { el.classList.add('is-loading'); el.setAttribute('aria-busy', 'true'); }); }
  function off(ids) { each(ids, function (el) { el.classList.remove('is-loading'); el.removeAttribute('aria-busy'); }); }

  // Removes the full-page skeleton shown while the sign-in state is checked.
  function bootDone() {
    var boot = document.getElementById('bootSkel');
    if (boot) boot.parentNode.removeChild(boot);
  }

  window.SospiriSkel = { bar: bar, rows: rows, list: list, statusRows: statusRows, facts: facts, on: on, off: off, bootDone: bootDone };
})();
