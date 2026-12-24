'use strict';
const express = require('express');
const { ah, HttpError } = require('../http');
const { requireAdmin } = require('../security');
const v = require('../vouchers');

const router = express.Router();
router.use(requireAdmin);

function voucherId(param) {
  const id = Number(param);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'Invalid voucher id.');
  return id;
}

router.get('/summary', ah(async (req, res) => res.json(await v.summary())));

router.get('/vouchers', ah(async (req, res) => {
  res.json({ vouchers: await v.listVouchers({ status: req.query.status || null, q: req.query.q }) });
}));

router.get('/vouchers/:id', ah(async (req, res) => {
  res.json(await v.getAdminVoucherDetail(voucherId(req.params.id)));
}));

// Customer link for a voucher, so admin can resend it. reissue=true creates a new link.
router.post('/vouchers/:id/link', ah(async (req, res) => {
  res.json(await v.voucherLink({ id: voucherId(req.params.id) }, { actor: req.user.username, reissue: (req.body || {}).reissue === true }));
}));

router.get('/redemptions', ah(async (req, res) => {
  res.json({ redemptions: await v.recentRedemptions({ limit: 200, q: req.query.q }) });
}));

router.post('/vouchers/complimentary', ah(async (req, res) => {
  res.status(201).json(await v.createComplimentary(req.body || {}, req.user.username));
}));

router.post('/vouchers/:id/cancel', ah(async (req, res) => {
  res.json({ voucher: await v.cancelVoucher(voucherId(req.params.id), { reason: (req.body || {}).reason, actor: req.user.username }) });
}));

router.post('/vouchers/:id/refund', ah(async (req, res) => {
  res.json({ voucher: await v.refundVoucher(voucherId(req.params.id), { reason: (req.body || {}).reason, actor: req.user.username }) });
}));

router.get('/settings', ah(async (req, res) => res.json(await v.settingsView())));

router.put('/settings/default-validity', ah(async (req, res) => {
  res.json(await v.setDefaultValidity({ validityDays: (req.body || {}).validityDays, actor: req.user.username }));
}));

// Gift card amounts. "amounts" is always a list (SGD), so single and bulk actions use the same endpoints.
router.post('/denominations', ah(async (req, res) => {
  const b = req.body || {};
  res.status(201).json(await v.addDenominations({ amounts: b.amounts, validityDays: b.validityDays, actor: req.user.username }));
}));

router.patch('/denominations', ah(async (req, res) => {
  const b = req.body || {};
  res.json(await v.updateDenominations({ amounts: b.amounts, validityDays: b.validityDays, active: b.active, actor: req.user.username }));
}));

router.post('/denominations/remove', ah(async (req, res) => {
  res.json(await v.removeDenominations({ amounts: (req.body || {}).amounts, actor: req.user.username }));
}));

router.get('/audit', ah(async (req, res) => res.json({ entries: await v.getAudit(200) })));

module.exports = router;
