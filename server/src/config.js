'use strict';
const path = require('path');

module.exports = {
  port: Number(process.env.PORT || 3000),
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/$/, ''),
  paymentMode: process.env.PAYMENT_MODE || 'simulate',
  emailFrom: process.env.EMAIL_FROM || 'Sospiri <onboarding@resend.dev>',
  resendApiKey: process.env.RESEND_API_KEY || '',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  // Development only: "username:password" pairs used to prefill the sign-in forms. Ignored outside simulate mode.
  devLoginStaff: process.env.DEV_LOGIN_STAFF || '',
  devLoginAdmin: process.env.DEV_LOGIN_ADMIN || '',
  // Other sites allowed to call the public purchase API (e.g. Live Server now, Squarespace later). Comma-separated.
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
  // Encrypts each voucher's secret token so staff/admin can copy the customer link again later.
  // Keep it secret and never change it, or links saved earlier can no longer be shown (they can be re-created).
  linkSecret: process.env.VOUCHER_LINK_SECRET || '',
  mongoUri: process.env.MONGODB_URI || '',
  mongoDb: process.env.MONGODB_DB || 'sospiri',
  outboxDir: path.join(__dirname, '..', 'outbox'),
  siteRoot: path.join(__dirname, '..', '..')
};
