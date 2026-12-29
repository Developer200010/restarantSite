'use strict';
const express = require('express');
const { ah, HttpError } = require('../http');
const { requirePermission: need } = require('../security');
const { can } = require('../roles');
const v = require('../vouchers');
const users = require('../users');
const promos = require('../promos');

const router = express.Router();

function numericId(param, label = 'voucher') {
  const id = Number(param);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(400, `Invalid ${label} id.`);
  return id;
}
const voucherId = (param) => numericId(param);

/* ---------- Vouchers (marketing, finance, admin) ---------- */

router.get('/summary', need('vouchers.view'), ah(async (req, res) => {
  res.json(await v.summary({ withActivity: can(req.user, 'audit.view') }));
}));

router.get('/vouchers', need('vouchers.view'), ah(async (req, res) => {
  res.json({ vouchers: await v.listVouchers({ status: req.query.status || null, q: req.query.q, source: req.query.source || null }) });
}));

router.get('/vouchers/:id', need('vouchers.view'), ah(async (req, res) => {
  res.json(await v.getAdminVoucherDetail(voucherId(req.params.id)));
}));

// Customer link for a voucher, so it can be resent. reissue=true creates a new link.
router.post('/vouchers/:id/link', need('vouchers.link'), ah(async (req, res) => {
  res.json(await v.voucherLink({ id: voucherId(req.params.id) }, { actor: req.user, reissue: (req.body || {}).reissue === true }));
}));

// Free promo voucher from a promo type.
router.post('/vouchers/promo', need('promo.issue'), ah(async (req, res) => {
  res.status(201).json(await v.createPromoVoucher(req.body || {}, req.user));
}));

// Complimentary (goodwill) voucher: custom value, no promo type.
router.post('/vouchers/complimentary', need('complimentary.issue'), ah(async (req, res) => {
  res.status(201).json(await v.createComplimentary(req.body || {}, req.user));
}));

router.post('/vouchers/:id/cancel', need('vouchers.void'), ah(async (req, res) => {
  res.json({ voucher: await v.cancelVoucher(voucherId(req.params.id), { reason: (req.body || {}).reason, actor: req.user }) });
}));

router.post('/vouchers/:id/restore', need('vouchers.restore'), ah(async (req, res) => {
  res.json({ voucher: await v.restoreVoucher(voucherId(req.params.id), { reason: (req.body || {}).reason, actor: req.user }) });
}));

router.post('/vouchers/:id/refund', need('vouchers.refund'), ah(async (req, res) => {
  res.json({ voucher: await v.refundVoucher(voucherId(req.params.id), { reason: (req.body || {}).reason, actor: req.user }) });
}));

router.post('/vouchers/:id/amend', need('vouchers.amend'), ah(async (req, res) => {
  res.json({ voucher: await v.amendVoucher(voucherId(req.params.id), req.body || {}, req.user) });
}));

/* ---------- Promo types: name, code prefix, face value, minimum spend (marketing, admin) ---------- */

// Issuers see the active types (to choose one); promo managers see all of them.
router.get('/promo-types', need('promo.issue', 'promos.manage'), ah(async (req, res) => {
  res.json({ promoTypes: await promos.listPromoTypes({ activeOnly: !can(req.user, 'promos.manage') }) });
}));

router.post('/promo-types', need('promos.manage'), ah(async (req, res) => {
  res.status(201).json({ promoType: await promos.createPromoType(req.body || {}, req.user) });
}));

router.patch('/promo-types/:id', need('promos.manage'), ah(async (req, res) => {
  res.json({ promoType: await promos.updatePromoType(numericId(req.params.id, 'promo type'), req.body || {}, req.user) });
}));

/* ---------- Redemptions, bill photos, reports (finance, admin) ---------- */

router.get('/redemptions', need('redemptions.view'), ah(async (req, res) => {
  res.json({ redemptions: await v.recentRedemptions({ limit: 200, q: req.query.q }) });
}));

router.get('/bill-photos/:id', need('redemptions.view'), ah(async (req, res) => {
  const p = await v.getBillPhoto(req.params.id);
  res.setHeader('Content-Type', p.contentType);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('Content-Disposition', 'inline');
  res.end(p.data);
}));

router.get('/reports/summary', need('reports.export'), ah(async (req, res) => {
  res.json(await v.reportSummary({ from: req.query.from, to: req.query.to }));
}));

function sendCsv(res, name, csv) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(csv);
}

function sendXlsx(res, name, buf) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(buf);
}

// /export/vouchers.csv, /export/vouchers.xlsx, /export/redemptions.csv, /export/redemptions.xlsx
router.get('/export/:kind.:ext(csv|xlsx)', need('reports.export'), ah(async (req, res) => {
  const { kind, ext } = req.params;
  if (kind !== 'vouchers' && kind !== 'redemptions') return res.status(404).json({ error: 'Unknown export.' });
  const q = req.query;
  const args = kind === 'vouchers' ? { from: q.from, to: q.to, status: q.status || null } : { from: q.from, to: q.to };
  const file = `sospiri-${kind}_${String(q.from).replace(/[^0-9-]/g, '')}_to_${String(q.to).replace(/[^0-9-]/g, '')}.${ext}`;
  if (ext === 'xlsx') {
    const buf = kind === 'vouchers' ? await v.exportVouchersXlsx(args) : await v.exportRedemptionsXlsx(args);
    await v.logExport(kind, { ...q, format: 'xlsx' }, req.user);
    return sendXlsx(res, file, buf);
  }
  const csv = kind === 'vouchers' ? await v.exportVouchersCsv(args) : await v.exportRedemptionsCsv(args);
  await v.logExport(kind, { ...q, format: 'csv' }, req.user);
  sendCsv(res, file, csv);
}));

router.get('/audit', need('audit.view'), ah(async (req, res) => res.json({ entries: await v.getAudit(200, req.query.q) })));

/* ---------- Settings and users (admin only) ---------- */

router.get('/settings', need('settings.manage'), ah(async (req, res) => {
  res.json({ ...(await v.settingsView()), redemptionRules: await v.getRedemptionRules() });
}));

router.put('/settings/default-validity', need('settings.manage'), ah(async (req, res) => {
  res.json(await v.setDefaultValidity({ validityDays: (req.body || {}).validityDays, actor: req.user }));
}));

router.put('/settings/redemption-rules', need('settings.manage'), ah(async (req, res) => {
  res.json(await v.setRedemptionRules({ requireBillPhoto: (req.body || {}).requireBillPhoto, actor: req.user }));
}));

// Gift card amounts. "amounts" is always a list (SGD), so single and bulk actions use the same endpoints.
router.post('/denominations', need('settings.manage'), ah(async (req, res) => {
  const b = req.body || {};
  res.status(201).json(await v.addDenominations({ amounts: b.amounts, validityDays: b.validityDays, actor: req.user }));
}));

router.patch('/denominations', need('settings.manage'), ah(async (req, res) => {
  const b = req.body || {};
  res.json(await v.updateDenominations({ amounts: b.amounts, validityDays: b.validityDays, active: b.active, actor: req.user }));
}));

router.post('/denominations/remove', need('settings.manage'), ah(async (req, res) => {
  res.json(await v.removeDenominations({ amounts: (req.body || {}).amounts, actor: req.user }));
}));

router.get('/users', need('users.manage'), ah(async (req, res) => res.json({ users: await users.listUsers() })));

router.post('/users', need('users.manage'), ah(async (req, res) => {
  res.status(201).json({ user: await users.createUser(req.body || {}, req.user) });
}));

router.delete('/users/:id', need('users.manage'), ah(async (req, res) => {
  res.json({ user: await users.deleteUser(numericId(req.params.id, 'user'), req.user) });
}));

router.patch('/users/:id', need('users.manage'), ah(async (req, res) => {
  res.json({ user: await users.updateUser(numericId(req.params.id, 'user'), req.body || {}, req.user) });
}));

module.exports = router;
