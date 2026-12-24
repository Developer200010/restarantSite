'use strict';
const crypto = require('crypto');
const config = require('./config');
const { col, tx, nextId } = require('./db');
const { HttpError } = require('./http');
const { newCode, newToken, sha256, sealToken, openToken } = require('./security');
const { sendVoucherEmails } = require('./email');

const STATUSES = ['pending_payment', 'active', 'partially_redeemed', 'fully_redeemed', 'expired', 'cancelled', 'refunded'];
const REDEEMABLE = ['active', 'partially_redeemed'];
const LABELS = {
  pending_payment: 'pending payment', active: 'active', partially_redeemed: 'partially redeemed',
  fully_redeemed: 'fully redeemed', expired: 'expired', cancelled: 'cancelled', refunded: 'refunded'
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DENOMINATIONS = 20;
const MAX_DENOMINATION_CENTS = 500000; // SGD 5,000

// Dates are stored as ISO strings (UTC), which sort and compare correctly as text.
const nowIso = () => new Date().toISOString();
const addDays = (iso, days) => new Date(Date.parse(iso) + days * 86400000).toISOString();
const money = (cents) => 'SGD ' + (cents / 100).toFixed(2);

/* ---------- Validation (server-side; the browser is never trusted) ---------- */

function toCents(value) {
  const n = typeof value === 'number' ? value : Number(String(value == null ? '' : value).trim());
  const cents = Math.round(n * 100);
  if (!Number.isFinite(n) || n <= 0 || n > 50000 || Math.abs(cents - n * 100) > 1e-6) {
    throw new HttpError(400, 'Enter a valid amount in SGD (up to 2 decimal places).');
  }
  return cents;
}

function text(value, label, { max = 120, required = true } = {}) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (required && !s) throw new HttpError(400, `${label} is required.`);
  if (s.length > max) throw new HttpError(400, `${label} must be ${max} characters or fewer.`);
  return s;
}

function email(value, label) {
  const s = text(value, label, { max: 254 });
  if (!EMAIL_RE.test(s)) throw new HttpError(400, `${label} is not a valid email address.`);
  return s;
}

// Case-insensitive "contains" search with regex characters escaped. Returns null when empty.
function searchRegex(q) {
  const s = String(q == null ? '' : q).trim().slice(0, 60);
  return s ? new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
}

async function audit(action, voucherId, actor, details, session) {
  await col('audit_log').insertOne({
    created_at: nowIso(), action, voucher_id: voucherId == null ? null : voucherId, actor, details: details || {}
  }, { session });
}

/* ---------- Settings: amounts on sale, each with its own validity ---------- */

async function readSetting(key, session) {
  const doc = await col('settings').findOne({ _id: key }, { session });
  return doc ? doc.value : null;
}
async function writeSetting(key, value, session) {
  await col('settings').updateOne({ _id: key }, { $set: { value } }, { upsert: true, session });
}

// denominations: [{ amount_cents, validity_days, active }] sorted by amount.
async function getSettings(session) {
  const denominations = ((await readSetting('denominations', session)) || []).slice()
    .sort((a, b) => a.amount_cents - b.amount_cents);
  const validityDays = Number(await readSetting('validity_days', session)) || 365;
  return {
    validityDays,
    denominations,
    denominationsCents: denominations.filter((d) => d.active).map((d) => d.amount_cents)
  };
}

async function settingsView(session) {
  const s = await getSettings(session);
  return { defaultValidityDays: s.validityDays, denominations: s.denominations };
}

function toDays(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 1825) {
    throw new HttpError(400, 'Validity must be between 1 day and 5 years (1825 days).');
  }
  return n;
}

function parseAmountList(amounts) {
  if (!Array.isArray(amounts) || !amounts.length) throw new HttpError(400, 'Choose at least one amount.');
  if (amounts.length > MAX_DENOMINATIONS) throw new HttpError(400, `You can work with up to ${MAX_DENOMINATIONS} amounts at a time.`);
  const cents = [...new Set(amounts.map(toCents))];
  if (cents.some((c) => c > MAX_DENOMINATION_CENTS)) throw new HttpError(400, 'Each amount must be SGD 5,000 or less.');
  return cents;
}

function checkList(list) {
  if (list.length > MAX_DENOMINATIONS) throw new HttpError(400, `You can have up to ${MAX_DENOMINATIONS} amounts.`);
  if (!list.some((d) => d.active)) throw new HttpError(400, 'Keep at least one amount on sale.');
}

async function saveDenominations(list, session) {
  await writeSetting('denominations', list.sort((a, b) => a.amount_cents - b.amount_cents), session);
}

// Add one or many amounts, all with the same validity. Amounts that already exist are skipped.
async function addDenominations({ amounts, validityDays, actor }) {
  const cents = parseAmountList(amounts);
  const days = toDays(validityDays);
  return tx(async (session) => {
    const list = (await getSettings(session)).denominations;
    const existing = new Set(list.map((d) => d.amount_cents));
    const added = cents.filter((c) => !existing.has(c));
    const skipped = cents.filter((c) => existing.has(c));
    if (!added.length) throw new HttpError(409, 'These amounts already exist.');
    added.forEach((c) => list.push({ amount_cents: c, validity_days: days, active: true }));
    checkList(list);
    await saveDenominations(list, session);
    await audit('amounts_added', null, actor, { amounts_cents: added, validity_days: days }, session);
    return { ...(await settingsView(session)), added_cents: added, skipped_cents: skipped };
  });
}

// Bulk update: change validity and/or the on-sale flag for the selected amounts.
async function updateDenominations({ amounts, validityDays, active, actor }) {
  const cents = parseAmountList(amounts);
  const changes = {};
  if (validityDays !== undefined && validityDays !== null && validityDays !== '') changes.validity_days = toDays(validityDays);
  if (typeof active === 'boolean') changes.active = active;
  if (!Object.keys(changes).length) throw new HttpError(400, 'Nothing to update.');
  return tx(async (session) => {
    const list = (await getSettings(session)).denominations;
    const selected = new Set(cents);
    let count = 0;
    list.forEach((d) => { if (selected.has(d.amount_cents)) { Object.assign(d, changes); count++; } });
    if (!count) throw new HttpError(404, 'Those amounts were not found.');
    checkList(list);
    await saveDenominations(list, session);
    await audit('amounts_updated', null, actor, { amounts_cents: cents, ...changes }, session);
    return settingsView(session);
  });
}

// Removing an amount only stops new sales. Vouchers already issued keep their value and expiry.
async function removeDenominations({ amounts, actor }) {
  const cents = parseAmountList(amounts);
  return tx(async (session) => {
    const before = (await getSettings(session)).denominations;
    const selected = new Set(cents);
    const list = before.filter((d) => !selected.has(d.amount_cents));
    if (list.length === before.length) throw new HttpError(404, 'Those amounts were not found.');
    checkList(list);
    await saveDenominations(list, session);
    await audit('amounts_removed', null, actor, { amounts_cents: cents }, session);
    return settingsView(session);
  });
}

// Default validity: used for complimentary vouchers and pre-filled when adding new amounts.
async function setDefaultValidity({ validityDays, actor }) {
  const days = toDays(validityDays);
  return tx(async (session) => {
    await writeSetting('validity_days', days, session);
    await audit('default_validity_changed', null, actor, { validity_days: days }, session);
    return settingsView(session);
  });
}

/* ---------- Views ---------- */

async function getVoucherRow(id, session) {
  return col('vouchers').findOne({ id: Number(id) }, { session, projection: { _id: 0 } });
}

function effectiveStatus(v) {
  return REDEEMABLE.includes(v.status) && v.expires_at && v.expires_at < nowIso() ? 'expired' : v.status;
}

// What a customer may see. Never includes token_hash.
function publicView(v) {
  return {
    code: v.code || null,
    source: v.source,
    status: effectiveStatus(v),
    amount_cents: v.amount_cents,
    balance_cents: v.balance_cents,
    currency: v.currency,
    issued_at: v.issued_at || null,
    expires_at: v.expires_at || null,
    recipient_name: v.recipient_name,
    buyer_name: v.buyer_name || null,
    personal_message: v.personal_message || ''
  };
}

function adminView(v) {
  return {
    id: v.id,
    code: v.code || null,
    source: v.source,
    status: effectiveStatus(v),
    amount_cents: v.amount_cents,
    balance_cents: v.balance_cents,
    recipient_name: v.recipient_name,
    recipient_email: v.recipient_email || null,
    buyer_name: v.buyer_name || null,
    reason: v.reason || null,
    issued_at: v.issued_at || null,
    expires_at: v.expires_at || null,
    created_at: v.created_at
  };
}

// Marks overdue vouchers as expired. Unused balance is kept on record.
async function expireOverdue() {
  const ts = nowIso();
  await col('vouchers').updateMany(
    { status: { $in: REDEEMABLE }, expires_at: { $lt: ts } },
    { $set: { status: 'expired', updated_at: ts } }
  );
}

// Finds a voucher by secret token, display code, or internal id.
async function findVoucher({ token, code, id }, session) {
  const opts = { session, projection: { _id: 0 } };
  if (token) return col('vouchers').findOne({ token_hash: sha256(String(token)) }, opts);
  if (code) return col('vouchers').findOne({ code: String(code).trim().toUpperCase() }, opts);
  if (id != null) return getVoucherRow(id, session);
  return null;
}

async function redemptionsFor(voucherId) {
  return col('redemptions').find({ voucher_id: voucherId }, {
    projection: { _id: 0, amount_cents: 1, balance_after_cents: 1, created_at: 1, staff: 1 }
  }).sort({ created_at: 1 }).toArray();
}

/* ---------- Purchase flow ---------- */

// Step 1: customer submits the form. Creates a pending voucher and a payment order. Nothing is active yet.
async function createPurchase(input = {}) {
  const amountCents = toCents(input.amount);
  const rule = (await getSettings()).denominations.find((d) => d.active && d.amount_cents === amountCents);
  if (!rule) throw new HttpError(400, 'Please choose one of the available gift card amounts.');
  const buyerName = text(input.buyerName, 'Your name', { max: 80 });
  const buyerEmail = email(input.buyerEmail, 'Your email');
  const recipientName = text(input.recipientName, "Recipient's name", { max: 80 });
  const recipientEmail = email(input.recipientEmail, "Recipient's email");
  const message = text(input.message, 'Personal message', { max: 160, required: false });

  const orderId = crypto.randomUUID();
  await tx(async (session) => {
    const ts = nowIso();
    const id = await nextId('vouchers', session);
    // code and token_hash are added only when the voucher is issued (after payment).
    await col('vouchers').insertOne({
      id, source: 'purchase', status: 'pending_payment', amount_cents: amountCents, balance_cents: 0, currency: 'SGD',
      buyer_name: buyerName, buyer_email: buyerEmail, recipient_name: recipientName, recipient_email: recipientEmail,
      personal_message: message, reason: null, validity_days: rule.validity_days, created_at: ts, updated_at: ts
    }, { session });
    await col('payment_orders').insertOne({
      _id: orderId, voucher_id: id, amount_cents: amountCents, provider: config.paymentMode,
      status: 'pending', created_at: ts, completed_at: null
    }, { session });
    await audit('checkout_started', id, 'customer', { amount_cents: amountCents, order_id: orderId }, session);
  });
  return { orderId, amountCents };
}

// Activates a pending voucher: creates the code and secret token, sets balance and expiry.
// Runs inside the caller's transaction. Returns the plain token once (only its hash is stored).
async function issueVoucher(id, actor, { expiresAt } = {}, session) {
  const v = await getVoucherRow(id, session);
  if (!v || v.status !== 'pending_payment') throw new HttpError(409, 'This voucher is not awaiting activation.');
  const token = newToken();
  const code = newCode();
  const issued = nowIso();
  // Validity captured at checkout for that amount; otherwise the default validity.
  const days = v.validity_days || (await getSettings(session)).validityDays;
  const expires = expiresAt || addDays(issued, days);
  const res = await col('vouchers').updateOne(
    { id, status: 'pending_payment' },
    { $set: { status: 'active', code, token_hash: sha256(token), token_enc: sealToken(token), balance_cents: v.amount_cents, issued_at: issued, expires_at: expires, updated_at: issued } },
    { session }
  );
  if (res.modifiedCount !== 1) throw new HttpError(409, 'This voucher is not awaiting activation.');
  await audit('voucher_issued', id, actor, { code, amount_cents: v.amount_cents, expires_at: expires }, session);
  return { token };
}

// Email failures never undo a paid voucher. On a normal server emails go out in the background;
// on Vercel the function may be frozen after it responds, so we wait for them there.
async function sendEmails(row, token) {
  const job = sendVoucherEmails(row, token).catch((err) => console.error('[email] delivery failed:', err.message));
  if (process.env.VERCEL) await job;
}

// Absolute links built from PUBLIC_BASE_URL, so they work wherever the purchase page is hosted.
function voucherLinks(token) {
  const t = encodeURIComponent(token);
  return {
    voucher: `${config.publicBaseUrl}/voucher.html?t=${t}`,
    redeem: `${config.publicBaseUrl}/staff/redeem.html?t=${t}`
  };
}

/*
 * Step 2: payment result.
 * In simulate mode, the buyer picks success or failure on our simulated checkout.
 * With Stripe, this is replaced by a verified webhook (checkout.session.completed) that runs the same logic.
 */
async function completeSimulatedPayment(orderId, outcome) {
  if (config.paymentMode !== 'simulate') throw new HttpError(404, 'Not found.');
  if (outcome !== 'success' && outcome !== 'failed') throw new HttpError(400, 'Invalid payment outcome.');

  const result = await tx(async (session) => {
    const order = await col('payment_orders').findOne({ _id: String(orderId) }, { session });
    if (!order) throw new HttpError(404, 'Order not found.');
    if (order.status !== 'pending') throw new HttpError(409, 'This order has already been processed.');
    const ts = nowIso();
    if (outcome === 'failed') {
      await col('payment_orders').updateOne({ _id: order._id }, { $set: { status: 'failed', completed_at: ts } }, { session });
      await audit('payment_failed', order.voucher_id, 'payment-provider', { order_id: order._id }, session);
      return { status: 'failed' };
    }
    await col('payment_orders').updateOne({ _id: order._id }, { $set: { status: 'paid', completed_at: ts } }, { session });
    await audit('payment_succeeded', order.voucher_id, 'payment-provider', { order_id: order._id }, session);
    const { token } = await issueVoucher(order.voucher_id, 'payment-provider', {}, session);
    return { status: 'paid', token, voucherId: order.voucher_id };
  });

  if (result.status === 'failed') return { status: 'failed' };
  const row = await getVoucherRow(result.voucherId);
  await sendEmails(row, result.token);
  return { status: 'paid', token: result.token, voucher: publicView(row), links: voucherLinks(result.token) };
}

async function getPublicByToken(token) {
  if (!token) return null;
  const v = await findVoucher({ token });
  return v ? publicView(v) : null;
}

/* ---------- Customer link for staff/admin (to resend if the customer lost it) ---------- */

/*
 * Returns the customer's voucher link. The token is stored encrypted (token_enc), so it can be shown again.
 * Vouchers issued before this existed (or if VOUCHER_LINK_SECRET changed) have no readable token:
 * then reissue=true creates a new link, and the old link and QR code stop working.
 * Every view or re-creation is written to the audit log.
 */
async function voucherLink(identifier, { actor, reissue = false }) {
  if (!config.linkSecret) {
    throw new HttpError(503, 'Customer links are not set up on the server (VOUCHER_LINK_SECRET is missing).', 'LINK_NOT_CONFIGURED');
  }
  const v = await findVoucher(identifier);
  if (!v || v.status === 'pending_payment' || !v.code) throw new HttpError(404, 'Voucher not found.');

  if (!reissue) {
    const token = v.token_enc ? openToken(v.token_enc) : null;
    if (!token) {
      throw new HttpError(409,
        'The original link for this voucher cannot be shown (it was issued before saved links were enabled). ' +
        'Create a new link to share it. The old link and QR code will stop working.', 'LINK_NEEDS_REISSUE');
    }
    await audit('link_viewed', v.id, actor, {});
    return { code: v.code, recipient_name: v.recipient_name, links: voucherLinks(token), reissued: false };
  }

  const token = newToken();
  await tx(async (session) => {
    const res = await col('vouchers').updateOne(
      { id: v.id, code: v.code },
      { $set: { token_hash: sha256(token), token_enc: sealToken(token), updated_at: nowIso() } },
      { session }
    );
    if (res.modifiedCount !== 1) throw new HttpError(409, 'This voucher changed. Please try again.');
    await audit('link_reissued', v.id, actor, { note: 'Old link and QR code disabled' }, session);
  });
  return { code: v.code, recipient_name: v.recipient_name, links: voucherLinks(token), reissued: true };
}

/* ---------- Staff redemption ---------- */

async function getStaffView(identifier) {
  await expireOverdue();
  const v = await findVoucher(identifier);
  if (!v || v.status === 'pending_payment') throw new HttpError(404, 'Voucher not found.');
  return { voucher: { ...publicView(v), id: v.id }, redemptions: await redemptionsFor(v.id) };
}

/*
 * Full or partial redemption, in a transaction. The update only succeeds if the balance and status
 * are still what we read, so two staff devices cannot both spend the same balance (the second one
 * conflicts, retries on fresh data and is then refused). The idempotency key stops a double-tap
 * or a network retry from charging twice.
 */
async function redeem({ token, code, amount, idempotencyKey, staff }) {
  const amountCents = toCents(amount);
  const key = typeof idempotencyKey === 'string' ? idempotencyKey : '';
  if (!/^[A-Za-z0-9-]{8,100}$/.test(key)) throw new HttpError(400, 'Missing request key. Please try again.');

  const replayOf = (r) => ({ replayed: true, voucherId: r.voucher_id, redeemedCents: r.amount_cents });
  try {
    return await tx(async (session) => {
      const replay = await col('redemptions').findOne({ idempotency_key: key }, { session });
      if (replay) return replayOf(replay);

      const v = await findVoucher({ token, code }, session);
      if (!v) throw new HttpError(404, 'Voucher not found.');
      const status = effectiveStatus(v);
      if (status === 'expired') throw new HttpError(409, 'This voucher has expired.');
      if (!REDEEMABLE.includes(status)) {
        throw new HttpError(409, `This voucher cannot be redeemed (status: ${LABELS[status] || status}).`);
      }
      if (amountCents > v.balance_cents) {
        throw new HttpError(409, `Amount exceeds the remaining balance of ${money(v.balance_cents)}.`);
      }

      const ts = nowIso();
      const newBalance = v.balance_cents - amountCents;
      const newStatus = newBalance === 0 ? 'fully_redeemed' : 'partially_redeemed';
      const upd = await col('vouchers').updateOne(
        { id: v.id, balance_cents: v.balance_cents, status: { $in: REDEEMABLE } },
        { $set: { balance_cents: newBalance, status: newStatus, updated_at: ts } },
        { session }
      );
      if (upd.modifiedCount !== 1) throw new HttpError(409, 'This voucher was just used. Check the balance and try again.');

      await col('redemptions').insertOne({
        voucher_id: v.id, code: v.code, recipient_name: v.recipient_name,
        staff_user_id: staff.id, staff: staff.username,
        amount_cents: amountCents, balance_after_cents: newBalance, idempotency_key: key, created_at: ts
      }, { session });
      await audit('redeemed', v.id, staff.username, { amount_cents: amountCents, balance_after_cents: newBalance }, session);
      return { replayed: false, voucherId: v.id, redeemedCents: amountCents };
    });
  } catch (err) {
    // Same key submitted twice at the same moment: the unique index stopped the second one.
    if (err && err.code === 11000) {
      const replay = await col('redemptions').findOne({ idempotency_key: key });
      if (replay) return replayOf(replay);
    }
    throw err;
  }
}

/* ---------- Admin: lists, reports, detail ---------- */

async function listVouchers({ status, q } = {}) {
  await expireOverdue();
  if (status && !STATUSES.includes(status)) throw new HttpError(400, 'Unknown status filter.');
  const filter = {};
  if (status) filter.status = status;
  const re = searchRegex(q);
  if (re) filter.$or = ['code', 'recipient_name', 'recipient_email', 'buyer_name', 'buyer_email'].map((f) => ({ [f]: re }));
  const rows = await col('vouchers').find(filter, { projection: { _id: 0 } }).sort({ id: -1 }).limit(500).toArray();
  return rows.map(adminView);
}

async function getAudit(limit = 200) {
  const entries = await col('audit_log').find({}).sort({ created_at: -1, _id: -1 }).limit(limit).toArray();
  const ids = [...new Set(entries.map((a) => a.voucher_id).filter((x) => x != null))];
  const codes = {};
  if (ids.length) {
    const vs = await col('vouchers').find({ id: { $in: ids } }, { projection: { _id: 0, id: 1, code: 1 } }).toArray();
    vs.forEach((v) => { codes[v.id] = v.code || null; });
  }
  return entries.map((a) => ({
    id: String(a._id), created_at: a.created_at, action: a.action, voucher_id: a.voucher_id,
    actor: a.actor, details: a.details || {}, code: a.voucher_id != null ? (codes[a.voucher_id] || null) : null
  }));
}

// Everything about one voucher for the admin detail panel.
async function getAdminVoucherDetail(id) {
  await expireOverdue();
  const v = await getVoucherRow(id);
  if (!v) throw new HttpError(404, 'Voucher not found.');
  const orders = await col('payment_orders').find({ voucher_id: v.id }).sort({ created_at: 1 }).toArray();
  const audits = await col('audit_log').find({ voucher_id: v.id }).sort({ created_at: -1, _id: -1 }).toArray();
  return {
    voucher: {
      ...adminView(v), buyer_email: v.buyer_email || null, personal_message: v.personal_message || '',
      currency: v.currency, updated_at: v.updated_at
    },
    redemptions: await redemptionsFor(v.id),
    orders: orders.map((o) => ({
      id: o._id, provider: o.provider, status: o.status, amount_cents: o.amount_cents,
      created_at: o.created_at, completed_at: o.completed_at
    })),
    audit: audits.map((a) => ({
      id: String(a._id), created_at: a.created_at, action: a.action, voucher_id: a.voucher_id, actor: a.actor, details: a.details || {}
    }))
  };
}

async function recentRedemptions({ limit = 50, staffId = null, q = '' } = {}) {
  const filter = {};
  if (staffId) filter.staff_user_id = staffId;
  const re = searchRegex(q);
  if (re) filter.$or = [{ code: re }, { recipient_name: re }, { staff: re }];
  const rows = await col('redemptions').find(filter).sort({ created_at: -1, _id: -1 }).limit(limit).toArray();
  return rows.map((r) => ({
    id: String(r._id), amount_cents: r.amount_cents, balance_after_cents: r.balance_after_cents,
    created_at: r.created_at, staff: r.staff, voucher_id: r.voucher_id, code: r.code, recipient_name: r.recipient_name
  }));
}

// Count and total of a numeric field for documents matching a filter.
async function totals(collection, match, field) {
  const [r] = await col(collection).aggregate([
    { $match: match },
    { $group: { _id: null, count: { $sum: 1 }, amount_cents: { $sum: '$' + field } } }
  ]).toArray();
  return { count: r ? r.count : 0, amount_cents: r ? r.amount_cents : 0 };
}

// Start of "today" in Singapore time, as an ISO timestamp.
function sgtStartOfToday() {
  const offset = 8 * 3600000;
  return new Date(Math.floor((Date.now() + offset) / 86400000) * 86400000 - offset).toISOString();
}

async function redemptionTotals(sinceIso, staffId = null) {
  const match = { created_at: { $gte: sinceIso } };
  if (staffId) match.staff_user_id = staffId;
  return totals('redemptions', match, 'amount_cents');
}

// Staff dashboard: today's totals (everyone and this staff member) and the latest redemptions.
async function staffOverview(user) {
  const since = sgtStartOfToday();
  return {
    today: await redemptionTotals(since),
    mine: await redemptionTotals(since, user.id),
    recent: await recentRedemptions({ limit: 8 })
  };
}

async function summary() {
  await expireOverdue();
  const byStatus = (await col('vouchers').aggregate([
    { $group: { _id: '$status', count: { $sum: 1 }, amount_cents: { $sum: '$amount_cents' }, balance_cents: { $sum: '$balance_cents' } } }
  ]).toArray()).map((r) => ({ status: r._id, count: r.count, amount_cents: r.amount_cents, balance_cents: r.balance_cents }));
  const outstanding = await totals('vouchers', { status: { $in: REDEEMABLE } }, 'balance_cents');
  const redeemed = await totals('redemptions', {}, 'amount_cents');
  return {
    byStatus,
    outstanding_cents: outstanding.amount_cents,
    redeemed_cents: redeemed.amount_cents,
    sold: await totals('vouchers', { source: 'purchase', status: { $ne: 'pending_payment' } }, 'amount_cents'),
    complimentary: await totals('vouchers', { source: 'complimentary' }, 'amount_cents'),
    today: await redemptionTotals(sgtStartOfToday()),
    recentActivity: await getAudit(8)
  };
}

/* ---------- Admin actions ---------- */

async function cancelVoucher(id, { reason, actor }) {
  const note = text(reason, 'Reason', { max: 200 });
  return tx(async (session) => {
    const v = await getVoucherRow(id, session);
    if (!v) throw new HttpError(404, 'Voucher not found.');
    if (!REDEEMABLE.includes(v.status)) throw new HttpError(409, 'Only active or partially redeemed vouchers can be cancelled.');
    await col('vouchers').updateOne({ id: v.id }, { $set: { status: 'cancelled', updated_at: nowIso() } }, { session });
    await audit('cancelled', v.id, actor, { reason: note, balance_cents_at_cancel: v.balance_cents }, session);
    return adminView(await getVoucherRow(id, session));
  });
}

// Records the refund. It does NOT move money: when Stripe is connected, call the Stripe refund API here.
async function refundVoucher(id, { reason, actor }) {
  const note = text(reason, 'Reason', { max: 200 });
  return tx(async (session) => {
    const v = await getVoucherRow(id, session);
    if (!v) throw new HttpError(404, 'Voucher not found.');
    if (v.source !== 'purchase') throw new HttpError(409, 'Only purchased vouchers can be refunded.');
    if (v.status !== 'active' || v.balance_cents !== v.amount_cents) {
      throw new HttpError(409, 'Only unused vouchers can be refunded in this version.');
    }
    await col('vouchers').updateOne({ id: v.id }, { $set: { status: 'refunded', balance_cents: 0, updated_at: nowIso() } }, { session });
    await col('payment_orders').updateMany({ voucher_id: v.id, status: 'paid' }, { $set: { status: 'refunded' } }, { session });
    await audit('refunded', v.id, actor, { reason: note, amount_cents: v.amount_cents, provider_refund_called: false }, session);
    return adminView(await getVoucherRow(id, session));
  });
}

// Admin-issued voucher with no payment. Requires a reason or campaign reference for the audit trail.
async function createComplimentary(input = {}, actor) {
  const amountCents = toCents(input.amount);
  if (amountCents > 500000) throw new HttpError(400, 'Complimentary vouchers are limited to SGD 5,000.');
  const recipientName = text(input.recipientName, 'Recipient name', { max: 80 });
  const recipientEmail = input.recipientEmail ? email(input.recipientEmail, "Recipient's email") : null;
  const reason = text(input.reason, 'Reason or campaign reference', { max: 200 });

  let expiresAt = null;
  if (input.expiresOn) {
    if (!DATE_RE.test(String(input.expiresOn))) throw new HttpError(400, 'Expiry date must be in YYYY-MM-DD format.');
    expiresAt = new Date(`${input.expiresOn}T23:59:59+08:00`).toISOString();
    if (Number.isNaN(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) {
      throw new HttpError(400, 'Expiry date must be in the future.');
    }
  }

  const { id, token } = await tx(async (session) => {
    const ts = nowIso();
    const voucherId = await nextId('vouchers', session);
    await col('vouchers').insertOne({
      id: voucherId, source: 'complimentary', status: 'pending_payment', amount_cents: amountCents, balance_cents: 0,
      currency: 'SGD', buyer_name: 'Sospiri', buyer_email: null, recipient_name: recipientName, recipient_email: recipientEmail,
      personal_message: '', reason, validity_days: null, created_at: ts, updated_at: ts
    }, { session });
    await audit('complimentary_created', voucherId, actor, { amount_cents: amountCents, reason }, session);
    const issued = await issueVoucher(voucherId, actor, { expiresAt }, session);
    return { id: voucherId, token: issued.token };
  });

  const row = await getVoucherRow(id);
  if (recipientEmail) await sendEmails(row, token);
  return { voucher: adminView(row), token, emailed: Boolean(recipientEmail) };
}

module.exports = {
  STATUSES, getSettings, settingsView, addDenominations, updateDenominations, removeDenominations,
  setDefaultValidity, createPurchase, completeSimulatedPayment,
  getPublicByToken, getStaffView, voucherLink, redeem, listVouchers, summary, getAudit,
  getAdminVoucherDetail, recentRedemptions, staffOverview,
  cancelVoucher, refundVoucher, createComplimentary, toCents, money
};
