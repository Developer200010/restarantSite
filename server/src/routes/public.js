'use strict';
const express = require('express');
const config = require('../config');
const { ah, HttpError } = require('../http');
const { rateLimit } = require('../security');
const v = require('../vouchers');

const router = express.Router();

// Amounts and validity for the public form. The server still re-validates everything on checkout.
router.get('/settings/public', ah(async (req, res) => {
  const onSale = (await v.getSettings()).denominations.filter((d) => d.active);
  res.json({
    denominations: onSale.map((d) => d.amount_cents / 100),
    options: onSale.map((d) => ({ amount: d.amount_cents / 100, validityDays: d.validity_days })),
    paymentMode: config.paymentMode
  });
}));

router.post('/vouchers/checkout', ah(async (req, res) => {
  const order = await v.createPurchase(req.body || {});
  res.status(201).json({ orderId: order.orderId, amount: order.amountCents / 100 });
}));

router.post('/payments/simulate/:orderId', ah(async (req, res) => {
  res.json(await v.completeSimulatedPayment(req.params.orderId, (req.body || {}).outcome));
}));

// Customer voucher page. The 192-bit token makes guessing impractical; we still rate-limit per IP.
router.post('/vouchers/lookup', rateLimit({
  windowMs: 60 * 1000, max: 60, keyFn: (r) => 'lookup:' + r.ip
}), ah(async (req, res) => {
  const voucher = await v.getPublicByToken((req.body || {}).token);
  if (!voucher) throw new HttpError(404, 'Voucher not found.');
  res.json({ voucher });
}));

module.exports = router;
