'use strict';
// Vercel build step: copies only the public website files into public/.
// The same whitelist as server/src/app.js, so server code, .env.example and notes are never published.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'public');
const ITEMS = ['index.html', 'gift-cards.html', 'voucher.html', 'css', 'js', 'assets', 'staff', 'admin'];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const item of ITEMS) {
  const from = path.join(root, item);
  if (!fs.existsSync(from)) {
    console.warn(`[build] skipped missing ${item}`);
    continue;
  }
  fs.cpSync(from, path.join(out, item), { recursive: true });
}
console.log(`[build] copied ${ITEMS.length} site items to public/`);

// Scoped stylesheet for the Squarespace gift card widget (see squarespace/README.md).
const widgets = require('./build-widget-css');
fs.writeFileSync(path.join(out, 'css', 'gift-widget.css'), widgets.build());
fs.writeFileSync(path.join(out, 'css', 'home-widget.css'), widgets.buildHome());
console.log('[build] wrote css/gift-widget.css and css/home-widget.css');

// Squarespace site stylesheet, loaded by the Header code injection as plain CSS. Squarespace's own
// Custom CSS box runs everything through LESS, which silently dropped the whole stylesheet.
fs.copyFileSync(path.join(root, 'squarespace', 'custom.css'), path.join(out, 'css', 'squarespace-site.css'));
console.log('[build] wrote css/squarespace-site.css');
