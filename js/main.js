(function () {
  'use strict';
  document.documentElement.classList.add('js');

  var header = document.getElementById('siteHeader');
  var toggle = document.getElementById('navToggle');
  var nav = document.getElementById('mainNav');

  // Header shadow on scroll
  function onScroll() {
    header.classList.toggle('scrolled', window.scrollY > 10);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Mobile nav
  toggle.addEventListener('click', function () {
    var open = nav.classList.toggle('open');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  nav.querySelectorAll('a').forEach(function (a) {
    a.addEventListener('click', function () {
      nav.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
    });
  });

  // Active nav link on scroll
  var links = Array.prototype.slice.call(nav.querySelectorAll('a[href^="#"]:not(.btn)'));
  var map = links.map(function (l) {
    return { link: l, el: document.querySelector(l.getAttribute('href')) };
  }).filter(function (m) { return m.el; });
  if ('IntersectionObserver' in window && map.length) {
    var navIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          links.forEach(function (l) { l.classList.remove('active'); });
          var m = map.find(function (x) { return x.el === e.target; });
          if (m) m.link.classList.add('active');
        }
      });
    }, { rootMargin: '-40% 0px -55% 0px' });
    map.forEach(function (m) { navIO.observe(m.el); });
  }

  // ---- Scroll animations ----
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function mark(sel, type, step, base) {
    document.querySelectorAll(sel).forEach(function (el, i) {
      el.classList.add('anim');
      el.setAttribute('data-anim', type);
      el.style.setProperty('--d', ((base || 0) + i * (step || 0)).toFixed(2) + 's');
    });
  }
  mark('.story-head', 'left');
  mark('.story-body', 'right', 0, .15);
  mark('.story-head', 'left');
  mark('.venue', 'wipe', .18);
  mark('.menus .eyebrow', 'up');
  mark('.section-title', 'up', 0, .1);
  mark('.menu-card', 'zoom', .12, .15);
  mark('.gift-hero-inner > *', 'up', .12);
  mark('.steps', 'up');
  mark('.gift-grid > *', 'up', .15);
  mark('.footer-top', 'up');
  mark('.footer-cols > div', 'up', .12);
  mark('.footer-bottom', 'up');
  mark('.dh-credit', 'up');

  var items = document.querySelectorAll('.anim');
  if ('IntersectionObserver' in window && !reduce) {
    // Toggle on enter AND leave so the animation replays scrolling down or up
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting && e.intersectionRatio >= 0.12) e.target.classList.add('in');
        else if (!e.isIntersecting) e.target.classList.remove('in');
      });
    }, { threshold: [0, 0.12], rootMargin: '0px 0px -6% 0px' });
    items.forEach(function (el) {
      if (el.getAttribute('data-anim') !== 'wipe') io.observe(el);
    });
    // clipped (wipe) panels can't be seen by the observer, so watch their wrapper
    var wrap = document.querySelector('.venues');
    if (wrap) {
      var wio = new IntersectionObserver(function (entries) {
        var e = entries[0];
        wrap.querySelectorAll('.anim').forEach(function (el) {
          if (e.isIntersecting && e.intersectionRatio >= 0.2) el.classList.add('in');
          else if (!e.isIntersecting) el.classList.remove('in');
        });
      }, { threshold: [0, 0.2] });
      wio.observe(wrap);
    }
  } else {
    items.forEach(function (el) { el.classList.add('in'); });
  }

  // Scroll progress bar + hero parallax
  var bar = document.createElement('div');
  bar.className = 'scroll-progress';
  document.body.appendChild(bar);
  var heroBg = document.querySelector('.hero-bg');
  var heroContent = document.querySelector('.hero-content');
  var hero = document.querySelector('.hero');
  var ticking = false;
  function frame() {
    var max = document.documentElement.scrollHeight - window.innerHeight;
    bar.style.transform = 'scaleX(' + (max > 0 ? window.scrollY / max : 0) + ')';
    if (!reduce && hero) {
      var h = hero.offsetHeight, y = Math.min(window.scrollY, h);
      if (heroBg) heroBg.style.transform = 'translate3d(0,' + (y * 0.25).toFixed(1) + 'px,0) scale(' + (1 + y / h * 0.08).toFixed(3) + ')';
      if (heroContent) {
        heroContent.style.transform = 'translate3d(0,' + (y * 0.12).toFixed(1) + 'px,0)';
        heroContent.style.opacity = Math.max(0, 1 - y / (h * 0.75)).toFixed(2);
      }
    }
    ticking = false;
  }
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; requestAnimationFrame(frame); }
  }, { passive: true });
  frame();

  // Newsletter (static demo – no backend)
  var form = document.getElementById('newsletterForm');
  var note = document.getElementById('formNote');
  var original = note.textContent;
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var valid = true;
    form.querySelectorAll('input').forEach(function (i) {
      var ok = i.type === 'email' ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.value.trim()) : i.value.trim().length > 0;
      i.classList.toggle('invalid', !ok);
      if (!ok) valid = false;
    });
    if (valid) {
      note.textContent = 'Thank you for subscribing!';
      form.reset();
      setTimeout(function () { note.textContent = original; }, 5000);
    } else {
      note.textContent = 'Please enter your first name and a valid email address.';
    }
  });
})();
