'use strict';
const express = require('express');
const path = require('path');
const config = require('./config');

const publicRoutes = require('./routes/public');
const staffRoutes = require('./routes/staff');
const adminRoutes = require('./routes/admin');

const app = express();
const root = config.siteRoot;

app.disable('x-powered-by');
// Behind a hosting proxy (Render, Railway...), set TRUST_PROXY=1 so req.ip is the visitor's IP
// and rate limits apply per visitor instead of to everyone at once.
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
// Redemptions may carry a bill photo (shrunk in the browser, max 2 MB after decoding). Everything else stays small.
app.use('/api/staff/redeem', express.json({ limit: '3mb' }));
app.use(express.json({ limit: '16kb' }));

// CORS for the public purchase endpoints only. Staff and admin APIs stay same-origin.
const PUBLIC_API = ['/api/settings/public', '/api/vouchers', '/api/payments'];
app.use(PUBLIC_API, (req, res, next) => {
  const origin = (req.headers.origin || '').replace(/\/$/, '');
  if (origin && config.allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// API
app.use('/api', publicRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// Static files. Only whitelisted folders and pages are served, so server/ (code, .env, database) never is.
['css', 'js', 'assets'].forEach((dir) => app.use('/' + dir, express.static(path.join(root, dir))));
app.use('/staff', express.static(path.join(root, 'staff'), { extensions: ['html'] }));
app.use('/admin', express.static(path.join(root, 'admin'), { extensions: ['html'] }));

const PAGES = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/gift-cards.html': 'gift-cards.html',
  '/voucher.html': 'voucher.html'
};
Object.entries(PAGES).forEach(([route, file]) => {
  app.get(route, (req, res) => res.sendFile(path.join(root, file)));
});

// Error handler
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The upload is too large. Please take the photo again.' });
  const status = err.status && err.status >= 400 ? err.status : 500;
  if (status >= 500) console.error(err);
  const body = { error: status >= 500 ? 'Something went wrong. Please try again.' : err.message };
  if (status < 500 && typeof err.code === 'string') body.code = err.code;
  res.status(status).json(body);
});

module.exports = app;
