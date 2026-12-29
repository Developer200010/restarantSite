/*
 * Sospiri date picker: replaces every <input type="date"> with a styled field and calendar pop-up.
 *
 * The original input stays in the page (as a hidden input) and keeps holding the value as
 * YYYY-MM-DD, so existing code that reads or sets input.value, listens for "change", or uses
 * input.min / input.max keeps working unchanged. Setting input.value from code updates the field.
 *
 * Options, as attributes on the original input:
 *   placeholder="..."   text shown when empty (default "Select a date")
 *   data-required       hide the "Clear" button (a date must always be chosen)
 *
 * Keyboard: arrows move a day / week, PageUp / PageDown a month, Home / End the week,
 * Enter or Space chooses, Esc closes.
 */
(function () {
  'use strict';
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var CAL = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
  var PREV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
  var NEXT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  var valueDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getMonth() === +m[2] - 1 ? d : null;
  }
  function today() { var n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function addMonths(d, n) {
    var t = new Date(d.getFullYear(), d.getMonth() + n, 1);
    var last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
    t.setDate(Math.min(d.getDate(), last));
    return t;
  }
  function pretty(d) { return WEEKDAY[d.getDay()] + ', ' + d.getDate() + ' ' + SHORT[d.getMonth()] + ' ' + d.getFullYear(); }

  var open = null; // the picker currently showing its calendar

  function Picker(input) {
    var self = this;
    this.input = input;
    input.type = 'hidden';
    input.classList.add('dp-source');

    this.field = document.createElement('button');
    this.field.type = 'button';
    this.field.className = 'dp-field';
    this.field.setAttribute('aria-haspopup', 'dialog');
    this.field.setAttribute('aria-expanded', 'false');
    this.field.innerHTML = CAL + '<span class="dp-text"></span>';
    input.insertAdjacentElement('afterend', this.field);

    // Keep the field in step when code sets input.value.
    Object.defineProperty(input, 'value', {
      configurable: true,
      get: function () { return valueDesc.get.call(this); },
      set: function (v) { valueDesc.set.call(this, v); self.render(); }
    });
    // A hidden input keeps its value on form.reset(), unlike a date input: restore the starting value ourselves.
    var initial = valueDesc.get.call(input);
    if (input.form) input.form.addEventListener('reset', function () {
      valueDesc.set.call(input, initial); // the reset itself leaves a hidden input untouched, so this is safe now
      self.render();
    });

    this.field.addEventListener('click', function (e) {
      e.preventDefault();
      if (open === self) self.close(); else self.show();
    });
    this.field.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); self.show(); }
    });
    this.render();
  }

  Picker.prototype.limits = function () {
    return { min: parse(this.input.getAttribute('min') || this.input.min), max: parse(this.input.getAttribute('max') || this.input.max) };
  };
  Picker.prototype.disabledDay = function (d) {
    var l = this.limits();
    return (l.min && d < l.min) || (l.max && d > l.max);
  };

  Picker.prototype.render = function () {
    var d = parse(this.input.value);
    var text = this.field.querySelector('.dp-text');
    text.textContent = d ? pretty(d) : (this.input.getAttribute('placeholder') || 'Select a date');
    this.field.classList.toggle('is-empty', !d);
  };

  Picker.prototype.show = function () {
    if (open && open !== this) open.close();
    open = this;
    var sel = parse(this.input.value);
    var l = this.limits();
    var start = sel || today();
    if (l.min && start < l.min) start = l.min;
    if (l.max && start > l.max) start = l.max;
    this.focusDay = start;
    this.view = new Date(start.getFullYear(), start.getMonth(), 1);

    this.pop = document.createElement('div');
    this.pop.className = 'dp-pop';
    this.pop.setAttribute('role', 'dialog');
    this.pop.setAttribute('aria-label', 'Choose a date');
    document.body.appendChild(this.pop);
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'dp-backdrop';
    document.body.appendChild(this.backdrop);
    this.field.setAttribute('aria-expanded', 'true');
    this.field.classList.add('is-open');

    var self = this;
    this.onDoc = function (e) {
      if (!self.pop.contains(e.target) && !self.field.contains(e.target)) self.close();
    };
    this.onKey = function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); self.close(true); } };
    this.onMove = function () { self.place(); };
    document.addEventListener('mousedown', this.onDoc, true);
    document.addEventListener('touchstart', this.onDoc, true);
    document.addEventListener('keydown', this.onKey, true);
    window.addEventListener('resize', this.onMove);
    window.addEventListener('scroll', this.onMove, true);

    this.pop.addEventListener('click', function (e) { self.onClick(e); });
    this.pop.addEventListener('keydown', function (e) { self.onGridKey(e); });
    this.draw(true);
    this.place();
  };

  Picker.prototype.close = function (refocus) {
    if (open !== this) return;
    open = null;
    document.removeEventListener('mousedown', this.onDoc, true);
    document.removeEventListener('touchstart', this.onDoc, true);
    document.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('resize', this.onMove);
    window.removeEventListener('scroll', this.onMove, true);
    this.pop.remove();
    this.backdrop.remove();
    this.field.setAttribute('aria-expanded', 'false');
    this.field.classList.remove('is-open');
    if (refocus) this.field.focus();
  };

  Picker.prototype.place = function () {
    if (window.matchMedia('(max-width: 600px)').matches) { this.pop.classList.add('is-sheet'); this.pop.style.cssText = ''; return; }
    this.pop.classList.remove('is-sheet');
    var r = this.field.getBoundingClientRect();
    var w = this.pop.offsetWidth, h = this.pop.offsetHeight;
    var left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    var top = r.bottom + 6;
    if (top + h > window.innerHeight - 8 && r.top - h - 6 > 8) top = r.top - h - 6; // flip above when there is no room below
    this.pop.style.left = left + 'px';
    this.pop.style.top = Math.max(8, top) + 'px';
  };

  Picker.prototype.draw = function (focus) {
    var y = this.view.getFullYear(), m = this.view.getMonth();
    var sel = parse(this.input.value), now = today(), l = this.limits();
    var first = new Date(y, m, 1);
    var offset = (first.getDay() + 6) % 7; // Monday first
    var cells = '';
    for (var i = 0; i < 42; i++) {
      var d = new Date(y, m, 1 - offset + i);
      var cls = 'dp-day';
      if (d.getMonth() !== m) cls += ' is-out';
      if (+d === +now) cls += ' is-today';
      if (sel && +d === +sel) cls += ' is-selected';
      var off = this.disabledDay(d);
      var isFocus = +d === +this.focusDay;
      cells += '<button type="button" class="' + cls + '" data-date="' + iso(d) + '" role="gridcell"' +
        ' tabindex="' + (isFocus ? '0' : '-1') + '"' + (off ? ' disabled' : '') +
        (sel && +d === +sel ? ' aria-selected="true"' : '') +
        ' aria-label="' + pretty(d) + (+d === +now ? ' (today)' : '') + '">' + d.getDate() + '</button>';
    }
    var prevOff = l.min && new Date(y, m, 0) < l.min;
    var nextOff = l.max && new Date(y, m + 1, 1) > l.max;
    var todayOff = this.disabledDay(now);
    var required = this.input.hasAttribute('data-required');
    this.pop.innerHTML =
      '<div class="dp-head">' +
        '<button type="button" class="dp-nav" data-nav="-1" aria-label="Previous month"' + (prevOff ? ' disabled' : '') + '>' + PREV + '</button>' +
        '<div class="dp-title" aria-live="polite">' + MONTHS[m] + ' <span>' + y + '</span></div>' +
        '<button type="button" class="dp-nav" data-nav="1" aria-label="Next month"' + (nextOff ? ' disabled' : '') + '>' + NEXT + '</button>' +
      '</div>' +
      '<div class="dp-week" aria-hidden="true">' + DAYS.map(function (d) { return '<span>' + d + '</span>'; }).join('') + '</div>' +
      '<div class="dp-grid" role="grid">' + cells + '</div>' +
      '<div class="dp-foot">' +
        (required ? '<span></span>' : '<button type="button" class="dp-link" data-act="clear">Clear</button>') +
        '<button type="button" class="dp-link is-strong" data-act="today"' + (todayOff ? ' disabled' : '') + '>Today</button>' +
      '</div>';
    if (focus) {
      var f = this.pop.querySelector('.dp-day[tabindex="0"]');
      if (f) f.focus();
    }
  };

  Picker.prototype.pick = function (value) {
    valueDesc.set.call(this.input, value);
    this.render();
    this.input.dispatchEvent(new Event('input', { bubbles: true }));
    this.input.dispatchEvent(new Event('change', { bubbles: true }));
    this.close(true);
  };

  Picker.prototype.onClick = function (e) {
    var b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.hasAttribute('data-nav')) {
      this.view = addMonths(this.view, +b.getAttribute('data-nav'));
      this.focusDay = new Date(this.view.getFullYear(), this.view.getMonth(), Math.min(this.focusDay.getDate(), new Date(this.view.getFullYear(), this.view.getMonth() + 1, 0).getDate()));
      var dir = b.getAttribute('data-nav');
      this.draw(false);
      this.place();
      var again = this.pop.querySelector('[data-nav="' + dir + '"]');
      if (again && !again.disabled) again.focus(); else this.pop.querySelector('.dp-day[tabindex="0"]').focus();
      return;
    }
    var act = b.getAttribute('data-act');
    if (act === 'clear') return this.pick('');
    if (act === 'today') return this.pick(iso(today()));
    if (b.hasAttribute('data-date')) this.pick(b.getAttribute('data-date'));
  };

  Picker.prototype.onGridKey = function (e) {
    if (!e.target.classList.contains('dp-day')) return;
    var d = parse(e.target.getAttribute('data-date')), n = null;
    switch (e.key) {
      case 'ArrowLeft': n = addDays(d, -1); break;
      case 'ArrowRight': n = addDays(d, 1); break;
      case 'ArrowUp': n = addDays(d, -7); break;
      case 'ArrowDown': n = addDays(d, 7); break;
      case 'PageUp': n = addMonths(d, -1); break;
      case 'PageDown': n = addMonths(d, 1); break;
      case 'Home': n = addDays(d, -((d.getDay() + 6) % 7)); break;
      case 'End': n = addDays(d, 6 - ((d.getDay() + 6) % 7)); break;
      default: return;
    }
    e.preventDefault();
    var l = this.limits();
    if (l.min && n < l.min) n = l.min;
    if (l.max && n > l.max) n = l.max;
    this.focusDay = n;
    this.view = new Date(n.getFullYear(), n.getMonth(), 1);
    this.draw(true);
    this.place();
  };

  function enhance(root) {
    (root || document).querySelectorAll('input[type="date"]:not(.dp-source)').forEach(function (el) { el._dp = new Picker(el); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { enhance(); });
  else enhance();

  window.SospiriDatePicker = { enhance: enhance };
})();
