'use strict';
/*
 * Generates squarespace/gift-card-block.html from gift-cards.html: the hero, the purchase form and the
 * checkout popup, ready to paste into ONE Squarespace Code Block.
 * Run again after changing gift-cards.html:   node scripts/build-squarespace.js
 *
 * The block loads its CSS, scripts and images from the voucher server set in window.SOSPIRI_API_BASE
 * (Squarespace header code injection), so the address only has to be set in one place.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(ROOT, 'gift-cards.html'), 'utf8');

function between(startMarker, endMarker) {
  const a = page.indexOf(startMarker);
  if (a < 0) throw new Error('Not found in gift-cards.html: ' + startMarker);
  const b = page.indexOf(endMarker, a);
  if (b < 0) throw new Error('Not found in gift-cards.html: ' + endMarker);
  return page.slice(a, b + endMarker.length);
}

// Sections: hero + form (inside <main>), then the checkout popup + toast (before the scripts).
let main = between('<section class="gift-hero">', '</section>');
main += '\n\n' + between('<section class="gift-main">', '</section>');
const popup = between('<div class="modal" id="checkoutModal" hidden>', '<div class="toast" id="toast" role="status" aria-live="polite"></div>');

// Images: load from the voucher server (filled in by the loader below).
function remote(html) {
  return html
    .replace(/src="assets\//g, 'data-sg-src="/assets/')
    .replace(/style="background-image:url\('assets\/([^']+)'\)"/g, 'data-sg-bg="/assets/$1"');
}

// Voucher server used when the Squarespace header injection is not set (e.g. on a trial site).
const DEFAULT_BASE = process.env.SOSPIRI_API_BASE || 'https://restarantsite.vercel.app';

const out = `<!--
  SOSPIRI GIFT CARDS: paste this whole file into ONE Squarespace Code Block (Display: HTML).
  Generated from gift-cards.html by scripts/build-squarespace.js. Do not edit by hand; edit gift-cards.html and re-run.
  Voucher server: window.SOSPIRI_API_BASE from the header code injection, otherwise DEFAULT_BASE below.
-->
<style>
  /* Until the widget styles have loaded (and always inside the Squarespace editor, where scripts do not run),
     show a clean placeholder instead of the raw form. */
  .sospiri-gift:not(.sg-ready) > :not(.sg-placeholder) { display: none !important; }
  .sospiri-gift.sg-ready > .sg-placeholder { display: none !important; }
  .sg-placeholder { padding: 72px 24px; text-align: center; background: #fdfbf7; border: 1px dashed #e0d3c6;
    font-family: 'Lora', Georgia, serif; color: #5a4a40; }
  .sg-placeholder b { display: block; margin-bottom: 8px; font-size: 22px; font-weight: 500; color: #2b1d16; }
  .sg-placeholder small { display: block; margin-top: 10px; font-size: 13px; color: #8a7c70; }
  .sg-placeholder.sg-error { border-color: #a3261b; color: #a3261b; }
</style>

<div class="sospiri-gift" id="sospiriGift">
<div class="sg-placeholder" id="sgPlaceholder">
  <b>Sospiri Gift Cards</b>
  Loading the gift card form&hellip;
  <small>In the Squarespace editor the form is not shown. Open the published page (or Preview outside the editor) to see it.</small>
</div>
${remote(main)}
</div>`;
const out2 = `

<div class="sospiri-gift sg-portal">
${remote(popup)}
</div>

<script>
(function () {
  var DEFAULT_BASE = '${DEFAULT_BASE}';
  var base = String(window.SOSPIRI_API_BASE || DEFAULT_BASE).replace(/\\/$/, '');
  window.SOSPIRI_API_BASE = base; // used by api.js for all voucher requests
  var root = document.getElementById('sospiriGift');
  var placeholder = document.getElementById('sgPlaceholder');
  function fail(message) {
    placeholder.className = 'sg-placeholder sg-error';
    placeholder.innerHTML = '<b>Gift cards are temporarily unavailable</b>' + message;
  }
  // Fonts (normally loaded by the header injection; needed here when injection is not available).
  if (!document.querySelector('link[href*="family=Italianno"]')) {
    var f = document.createElement('link');
    f.rel = 'stylesheet';
    f.href = 'https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,500;0,600;1,400&family=Sacramento&family=Italianno&display=swap';
    document.head.appendChild(f);
  }
  // Images and background images from the voucher server.
  document.querySelectorAll('.sospiri-gift [data-sg-src]').forEach(function (img) { img.src = base + img.getAttribute('data-sg-src'); });
  document.querySelectorAll('.sospiri-gift [data-sg-bg]').forEach(function (el) {
    el.style.backgroundImage = 'url(' + base + el.getAttribute('data-sg-bg') + ')';
  });
  // Styles, then scripts in order (qr -> api -> gift).
  // Show the form only once its styles are in, so it never flashes unstyled.
  function ready() { root.classList.add('sg-ready'); }
  var css = document.getElementById('sospiriGiftCss');
  if (css) { ready(); } else {
    css = document.createElement('link');
    css.id = 'sospiriGiftCss'; css.rel = 'stylesheet'; css.href = base + '/css/gift-widget.css';
    css.onload = ready;
    css.onerror = function () { fail('<small>Could not load ' + css.href + '. Deploy the latest code to Vercel and check the voucher server address.</small>'); };
    document.head.appendChild(css);
  }
  ['/js/qr.js', '/js/api.js', '/js/gift.js'].forEach(function (src) {
    var s = document.createElement('script');
    s.src = base + src; s.async = false;
    document.body.appendChild(s);
  });
})();
</script>
`;

fs.mkdirSync(path.join(ROOT, 'squarespace'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'squarespace', 'gift-card-block.html'), out + out2);
console.log('[squarespace] wrote squarespace/gift-card-block.html');

/* ---------------------------------------------------------------------------
 * HOME PAGE: squarespace/home-block.html
 * Hero, Our Story, Venues and Menus from index.html, as one Code Block.
 * Pure HTML + CSS (no scripts), so it also shows correctly inside the Squarespace editor.
 * Images and styles load from the voucher server (Vercel). Header, promo bar and footer stay Squarespace's.
 *
 *   SOSPIRI_API_BASE=https://vouchers.sospiri.sg RESERVE_URL=https://... node scripts/build-squarespace.js
 * ------------------------------------------------------------------------- */
const HOME_BASE = DEFAULT_BASE.replace(/\/$/, '');
const RESERVE_URL = process.env.RESERVE_URL || '#reserve';
const home = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const hStart = home.indexOf('<section class="hero" id="reserve">');
const hEnd = home.indexOf('</main>', hStart);
if (hStart < 0 || hEnd < 0) throw new Error('Home sections not found in index.html');
const homeSections = home.slice(hStart, hEnd).trimEnd()
  .replace(/src="assets\//g, 'src="' + HOME_BASE + '/assets/')
  .replace(/url\('assets\//g, "url('" + HOME_BASE + '/assets/')
  .replace(/href="#reserve"/g, 'href="' + RESERVE_URL + '"');

const homeOut = `<!--
  SOSPIRI HOME PAGE: paste this whole file into ONE Squarespace Code Block (Display: HTML) on the Home page.
  Contains: Hero, Our Story, Venues, Menus (exactly like the custom site). Header, promo bar and footer are Squarespace's.
  Generated from index.html by scripts/build-squarespace.js. To change text or images: edit index.html, re-run, paste again.
  Styles: ${HOME_BASE}/css/home-widget.css
-->
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,500;0,600;1,400&family=Sacramento&family=Italianno&display=swap">
<link rel="stylesheet" href="${HOME_BASE}/css/home-widget.css">

<div class="sospiri-home">
    ${homeSections}
</div>
`;
fs.writeFileSync(path.join(ROOT, 'squarespace', 'home-block.html'), homeOut);
console.log('[squarespace] wrote squarespace/home-block.html');
