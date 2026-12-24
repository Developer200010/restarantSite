/*
 * Sospiri scroll animations for the Squarespace Code Blocks (home, gift cards, footer).
 * Same motion as the custom site (js/main.js): section reveals, venue wipes, menu card zooms,
 * hero entrance and parallax, scroll progress bar. Loaded by the Header code injection.
 *
 * Inside the Squarespace editor scripts do not run, so nothing is hidden there: the animation
 * styles only apply once this script adds the "js" class to a block (".sospiri-home.js .anim").
 */
(function () {
  'use strict';

  function start() {
    var roots = Array.prototype.slice.call(document.querySelectorAll('.sospiri-home, .sospiri-gift:not(.sg-portal)'));
    if (!roots.length) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function all(sel) {
      var out = [];
      roots.forEach(function (r) { out = out.concat(Array.prototype.slice.call(r.querySelectorAll(sel))); });
      return out;
    }
    function mark(sel, type, step, base) {
      all(sel).forEach(function (el, i) {
        el.classList.add('anim');
        el.setAttribute('data-anim', type);
        el.style.setProperty('--d', ((base || 0) + i * (step || 0)).toFixed(2) + 's');
      });
    }

    // Home
    mark('.story-head', 'left');
    mark('.story-body', 'right', 0, .15);
    mark('.venue', 'wipe', .18);
    mark('.menus .eyebrow', 'up');
    mark('.section-title', 'up', 0, .1);
    mark('.menu-card', 'zoom', .12, .15);
    // Gift cards
    mark('.gift-hero-inner > *', 'up', .12);
    mark('.steps', 'up');
    mark('.gift-grid > *', 'up', .15);
    // Footer
    mark('.footer-top', 'up');
    mark('.footer-cols > div', 'up', .12);
    mark('.footer-bottom', 'up');
    mark('.dh-credit', 'up');

    // Switch the animation styles on (hero entrance starts now).
    roots.forEach(function (r) { r.classList.add('js'); });

    var items = all('.anim');
    if ('IntersectionObserver' in window && !reduce) {
      // Replays when scrolling back up and down, like the custom site.
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting && e.intersectionRatio >= 0.12) e.target.classList.add('in');
          else if (!e.isIntersecting) e.target.classList.remove('in');
        });
      }, { threshold: [0, 0.12], rootMargin: '0px 0px -6% 0px' });
      items.forEach(function (el) { if (el.getAttribute('data-anim') !== 'wipe') io.observe(el); });
      // Wiped (clipped) venue panels are watched through their wrapper.
      all('.venues').forEach(function (wrap) {
        new IntersectionObserver(function (entries) {
          var e = entries[0];
          wrap.querySelectorAll('.anim').forEach(function (el) {
            if (e.isIntersecting && e.intersectionRatio >= 0.2) el.classList.add('in');
            else if (!e.isIntersecting) el.classList.remove('in');
          });
        }, { threshold: [0, 0.2] }).observe(wrap);
      });
    } else {
      items.forEach(function (el) { el.classList.add('in'); });
    }

    // Scroll progress bar (plum line over the top of the header) + hero parallax.
    var bar = document.createElement('div');
    bar.setAttribute('aria-hidden', 'true');
    bar.style.cssText = 'position:fixed;top:0;left:0;height:3px;width:100%;background:#5a0d3f;transform:scaleX(0);' +
      'transform-origin:left;z-index:100000;pointer-events:none';
    document.body.appendChild(bar);

    var hero = all('.hero')[0], heroBg = all('.hero-bg')[0], heroContent = all('.hero-content')[0];
    var gHero = all('.gift-hero')[0], gBg = all('.gift-hero-bg')[0], gInner = all('.gift-hero-inner')[0];
    var ticking = false;
    // Both heroes are at the top of their page, so the scroll position drives the effect.
    function parallax(box, bg, content) {
      var h = box.offsetHeight;
      if (!h) return;   // gift form still loading (hidden)
      var y = Math.min(window.scrollY, h);
      if (bg) bg.style.transform = 'translate3d(0,' + (y * 0.25).toFixed(1) + 'px,0) scale(' + (1.02 + y / h * 0.08).toFixed(3) + ')';
      if (content) {
        content.style.transform = 'translate3d(0,' + (y * 0.12).toFixed(1) + 'px,0)';
        content.style.opacity = Math.max(0, 1 - y / (h * 0.75)).toFixed(2);
      }
    }
    function frame() {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.transform = 'scaleX(' + (max > 0 ? window.scrollY / max : 0) + ')';
      if (!reduce) {
        if (hero) parallax(hero, heroBg, heroContent);
        if (gHero) parallax(gHero, gBg, gInner);
      }
      ticking = false;
    }
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; requestAnimationFrame(frame); }
    }, { passive: true });
    frame();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
