'use strict';
const express = require('express');
const { ah, HttpError } = require('../http');
const { col } = require('../db');
const { verifyPassword, createSession, sessionCookie, endSession, requireStaff, requirePermission, userInfo, rateLimit, SESSION_SECONDS } = require('../security');
const v = require('../vouchers');

const config = require('../config');

const router = express.Router();

// Development convenience: test credentials to prefill the sign-in form.
// Only in simulate mode. On a production host (NODE_ENV=production, e.g. Vercel) it also needs
// DEMO_LOGIN_PREFILL=true, an explicit opt-in for client demos. Never enable it with real payments.
router.get('/dev-login', (req, res) => {
  const demoAllowed = process.env.NODE_ENV !== 'production' || process.env.DEMO_LOGIN_PREFILL === 'true';
  if (config.paymentMode !== 'simulate' || !demoAllowed) {
    return res.status(404).json({ error: 'Not found.' });
  }
  const parse = (pair) => {
    const i = pair.indexOf(':');
    return i > 0 ? { username: pair.slice(0, i), password: pair.slice(i + 1) } : null;
  };
  const out = {};
  const staff = parse(config.devLoginStaff);
  const admin = parse(config.devLoginAdmin);
  if (staff) out.staff = staff;
  if (admin) out.admin = admin;
  res.json(out);
});

router.post('/login', rateLimit({
  windowMs: 15 * 60 * 1000, max: 10,
  keyFn: (r) => r.ip + '|' + String((r.body || {}).username || '').toLowerCase()
}), ah(async (req, res) => {
  const username = String((req.body || {}).username || '').trim().toLowerCase();
  const password = String((req.body || {}).password || '');
  const user = username ? await col('staff_users').findOne({ username, active: true }) : null;
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, 'Invalid username or password.');
  }
  res.setHeader('Set-Cookie', sessionCookie(await createSession(user.id), SESSION_SECONDS));
  res.json({ ...userInfo(user), rules: await v.getRedemptionRules() });
}));

router.post('/logout', ah(async (req, res) => {
  await endSession(req);
  res.setHeader('Set-Cookie', sessionCookie('', 0));
  res.json({ ok: true });
}));

// Who is signed in, what they may do, and the redemption rules (e.g. bill photo required).
router.get('/me', requireStaff, ah(async (req, res) => {
  res.json({ ...userInfo(req.user), rules: await v.getRedemptionRules() });
}));

// Only roles that redeem (operations, admin) can use the staff portal below.
const canRedeem = requirePermission('redeem');

router.get('/overview', canRedeem, ah(async (req, res) => {
  res.json(await v.staffOverview(req.user));
}));

router.get('/redemptions', canRedeem, ah(async (req, res) => {
  res.json({
    redemptions: await v.recentRedemptions({
      limit: 100,
      staffId: req.query.mine === '1' ? req.user.id : null,
      q: req.query.q
    })
  });
}));

router.post('/lookup', canRedeem, rateLimit({
  windowMs: 60 * 1000, max: 60, keyFn: (r) => 'staff-lookup:' + r.user.username
}), ah(async (req, res) => {
  const b = req.body || {};
  res.json(await v.getStaffView({ token: b.token, code: b.code }));
}));

// Customer link for a voucher (by code), so staff can resend it. reissue=true creates a new link.
router.post('/voucher-link', canRedeem, rateLimit({
  windowMs: 60 * 1000, max: 30, keyFn: (r) => 'staff-link:' + r.user.username
}), ah(async (req, res) => {
  const b = req.body || {};
  const code = typeof b.code === 'string' ? b.code.trim() : '';
  if (!code) throw new HttpError(400, 'Voucher code is required.');
  res.json(await v.voucherLink({ code }, { actor: req.user, reissue: b.reissue === true }));
}));

router.post('/redeem', canRedeem, rateLimit({
  windowMs: 60 * 1000, max: 120, keyFn: (r) => 'staff-redeem:' + r.user.username
}), ah(async (req, res) => {
  const b = req.body || {};
  const result = await v.redeem({
    token: b.token, code: b.code, amount: b.amount,
    idempotencyKey: b.idempotencyKey, staff: req.user,
    billNumber: b.billNumber, billPhoto: b.billPhoto, billAmount: b.billAmount, remarks: b.remarks
  });
  const view = await v.getStaffView({ id: result.voucherId });
  res.json({ redeemedCents: result.redeemedCents, replayed: result.replayed, ...view });
}));

module.exports = router;
