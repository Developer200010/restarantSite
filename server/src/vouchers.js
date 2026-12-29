'use strict';
const crypto = require('crypto');
const { toXlsx } = require('./xlsx');
const config = require('./config');
const { col, tx, nextId } = require('./db');
const { HttpError } = require('./http');
const { newCode, staffCode, newToken, sha256, sealToken, openToken } = require('./security');
const promos = require('./promos');
const { normalizeRole } = require('./roles');
const { sendVoucherEmails } = require('./email');

const STATUSES = ['pending_payment', 'active', 'partially_redeemed', 'fully_redeemed', 'expired', 'cancelled', 'refunded'];
const REDEEMABLE = ['active', 'partially_redeemed'];
// Status names used by Sospiri's outlets and finance team (and in every export).
//   Issued = not used yet · Active = partly used, balance left · Redeemed = fully used.
const LABELS = {
  pending_payment: 'Pending payment', active: 'Issued', partially_redeemed: 'Active',
  fully_redeemed: 'Redeemed', expired: 'Expired', cancelled: 'Voided', refunded: 'Refunded'
};
// Voucher types: paid online, free promo (campaign with fixed terms), complimentary (one-off goodwill gesture).
const SOURCES = ['purchase', 'promo', 'complimentary'];
const TYPE_LABELS = { purchase: 'Paid', promo: 'Free Promo', complimentary: 'Complimentary' };
const CODE_PREFIXES = { purchase: 'GIFT', promo: 'PROMO', complimentary: 'COMP' };
const GIFT_CARD_NAME = 'Sospiri Gift Card';
const COMPLIMENTARY_NAME = 'Complimentary voucher';
const staffIssued = (v) => v.source !== 'purchase';
// Name / campaign of a voucher. Vouchers created before names existed get a sensible default.
function voucherName(v) {
  return v.voucher_name || (v.source === 'purchase' ? GIFT_CARD_NAME : v.source === 'promo' ? 'Promo voucher' : COMPLIMENTARY_NAME);
}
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

// actor: a signed-in user { username, role } or a system name such as 'customer' or 'payment-provider'.
// The role is stored with the entry, so the log shows the role the person had at that moment.
async function audit(action, voucherId, actor, details, session) {
  const who = actor && typeof actor === 'object' ? actor : { username: actor, role: null };
  await col('audit_log').insertOne({
    created_at: nowIso(), action, voucher_id: voucherId == null ? null : voucherId,
    actor: who.username, actor_role: who.role ? normalizeRole(who.role) : null, details: details || {}
  }, { session });
}

// Current role of each username, for audit entries written before roles were stored with them.
async function roleMap(usernames) {
  const names = [...new Set(usernames.filter(Boolean))];
  const map = {};
  if (!names.length) return map;
  (await col('staff_users').find({ username: { $in: names } }, { projection: { _id: 0, username: 1, role: 1 } }).toArray())
    .forEach((u) => { map[u.username] = normalizeRole(u.role); });
  return map;
}
function auditView(a, roles) {
  return {
    id: String(a._id), created_at: a.created_at, action: a.action, voucher_id: a.voucher_id,
    actor: a.actor, actor_role: a.actor_role || roles[a.actor] || null, details: a.details || {}
  };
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
    voucher_type: TYPE_LABELS[v.source] || v.source,
    voucher_name: voucherName(v),
    min_spend_cents: v.min_spend_cents || 0,
    status: effectiveStatus(v),
    amount_cents: v.amount_cents,
    balance_cents: v.balance_cents,
    currency: v.currency,
    issued_at: v.issued_at || null,
    expires_at: v.expires_at || null,
    recipient_name: v.recipient_name,
    buyer_name: v.buyer_name || null,
    personal_message: v.personal_message || '',
    // Why the voucher was voided or refunded (shown to the customer on their voucher page).
    status_reason: ['cancelled', 'refunded'].includes(v.status) ? v.status_reason || null : null
  };
}

function adminView(v) {
  return {
    id: v.id,
    code: v.code || null,
    source: v.source,
    voucher_type: TYPE_LABELS[v.source] || v.source,
    voucher_name: voucherName(v),
    min_spend_cents: v.min_spend_cents || 0,
    promo_type_id: v.promo_type_id || null,
    status: effectiveStatus(v),
    amount_cents: v.amount_cents,
    balance_cents: v.balance_cents,
    recipient_name: v.recipient_name,
    recipient_email: v.recipient_email || null,
    buyer_name: v.buyer_name || null,
    reason: v.reason || null,
    status_reason: ['cancelled', 'refunded'].includes(v.status) ? v.status_reason || null : null,
    // Who issued it: the staff member for complimentary vouchers; purchased ones come from the customer online.
    created_by: staffIssued(v) ? v.created_by || null : null,
    created_by_role: staffIssued(v) ? v.created_by_role || null : null,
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
  const rows = await col('redemptions').find({ voucher_id: voucherId }, {
    projection: { _id: 0, amount_cents: 1, balance_after_cents: 1, created_at: 1, staff: 1, staff_user_id: 1, staff_code: 1,
      staff_name: 1, bill_number: 1, bill_amount_cents: 1, remarks: 1, bill_photo_id: 1 }
  }).sort({ created_at: 1 }).toArray();
  return rows.map(redemptionView);
}

// "STF-104 (Alex)": staff ID and name at the time of the redemption (older rows: built from the account).
function redeemedBy(r) {
  const code = r.staff_code || (r.staff_user_id ? staffCode(r.staff_user_id) : '');
  const name = r.staff_name || r.staff || '';
  return code ? `${code} (${name})` : name;
}
function redemptionView(r) {
  return {
    amount_cents: r.amount_cents, balance_after_cents: r.balance_after_cents, created_at: r.created_at,
    staff: r.staff, redeemed_by: redeemedBy(r), bill_number: r.bill_number || null,
    bill_amount_cents: r.bill_amount_cents == null ? null : r.bill_amount_cents, remarks: r.remarks || '',
    bill_photo_id: r.bill_photo_id || null
  };
}

/* ---------- Finance: bill number and bill photo on each redemption ---------- */

const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // after the browser shrinks it, a bill photo is usually 150-400 KB
const PHOTO_TYPES = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/webp': (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'
};

// Rules staff must follow when redeeming. Bill number is always required; the photo is switchable by admin.
async function getRedemptionRules(session) {
  const r = (await readSetting('redemption_rules', session)) || {};
  return { requireBillPhoto: r.require_bill_photo === true };
}
async function setRedemptionRules({ requireBillPhoto, actor }) {
  if (typeof requireBillPhoto !== 'boolean') throw new HttpError(400, 'Choose whether a bill photo is required.');
  await tx(async (session) => {
    await writeSetting('redemption_rules', { require_bill_photo: requireBillPhoto }, session);
    await audit('redemption_rules_changed', null, actor, { bill_photo_required: requireBillPhoto }, session);
  });
  return getRedemptionRules();
}

function billNumber(value) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) throw new HttpError(400, 'Enter the POS receipt / check number.');
  if (s.length > 40 || !/^[A-Za-z0-9#][A-Za-z0-9 #\-\/._]*$/.test(s)) {
    throw new HttpError(400, 'POS receipt / check no. can use letters, numbers, spaces and - / # . _ (up to 40 characters).');
  }
  return s.toUpperCase();
}

// Accepts a "data:image/...;base64,..." string. Checks type, size and the file's real signature.
function billPhoto(value) {
  if (value == null || value === '') return null;
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(typeof value === 'string' ? value : '');
  if (!m) throw new HttpError(400, 'The bill photo must be a JPEG, PNG or WebP image.');
  const data = Buffer.from(m[2], 'base64');
  if (!data.length || data.length > MAX_PHOTO_BYTES) throw new HttpError(400, 'The bill photo is too large (2 MB max). Please take it again.');
  if (!PHOTO_TYPES[m[1]](data)) throw new HttpError(400, 'The bill photo file is not a valid image.');
  return { contentType: m[1], data };
}

async function getBillPhoto(id) {
  const p = typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id) ? await col('bill_photos').findOne({ _id: id }) : null;
  if (!p) throw new HttpError(404, 'Photo not found.');
  return { contentType: p.content_type, data: Buffer.from(p.data.buffer || p.data) };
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
      personal_message: message, reason: null, validity_days: rule.validity_days, created_at: ts, updated_at: ts,
      voucher_name: GIFT_CARD_NAME, min_spend_cents: 0, code_prefix: 'GIFT'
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
  const prefix = v.code_prefix || CODE_PREFIXES[v.source] || 'GIFT';
  let code = newCode(prefix);
  for (let i = 0; i < 5 && (await col('vouchers').findOne({ code }, { session, projection: { _id: 1 } })); i++) code = newCode(prefix);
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
  if (!v) return null;
  await addStatusReason(v);
  return publicView(v);
}

// Vouchers voided before the reason was stored on the voucher: take it from the audit log.
async function addStatusReason(v) {
  if (!['cancelled', 'refunded'].includes(v.status) || v.status_reason) return;
  const a = await col('audit_log').find({ voucher_id: v.id, action: v.status }).sort({ created_at: -1 }).limit(1).next();
  if (a && a.details && a.details.reason) v.status_reason = a.details.reason;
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
async function redeem({ token, code, amount, idempotencyKey, staff, billNumber: rawBill, billPhoto: rawPhoto, billAmount, remarks: rawRemarks }) {
  const amountCents = toCents(amount);
  let billCents;
  try { billCents = toCents(billAmount); } catch (e) { throw new HttpError(400, 'Enter the bill amount (SGD) before the voucher is applied.'); }
  if (amountCents > billCents) throw new HttpError(400, `The voucher amount (${money(amountCents)}) cannot be more than the bill amount (${money(billCents)}).`);
  const remarks = text(rawRemarks, 'Remarks', { max: 200, required: false });
  const key = typeof idempotencyKey === 'string' ? idempotencyKey : '';
  if (!/^[A-Za-z0-9-]{8,100}$/.test(key)) throw new HttpError(400, 'Missing request key. Please try again.');
  const bill = billNumber(rawBill);
  const photo = billPhoto(rawPhoto);
  if (!photo && (await getRedemptionRules()).requireBillPhoto) {
    throw new HttpError(400, 'Please take a photo of the bill before redeeming.');
  }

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
      // Free promo rule: the bill must reach the voucher's minimum spend.
      if (v.min_spend_cents && billCents < v.min_spend_cents) {
        const err = new HttpError(400, `Minimum spend not met. This voucher needs a bill of at least ${money(v.min_spend_cents)} (bill entered: ${money(billCents)}).`);
        err.code = 'MIN_SPEND_NOT_MET';
        throw err;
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

      let photoId = null;
      if (photo) {
        photoId = crypto.randomUUID();
        await col('bill_photos').insertOne({
          _id: photoId, voucher_id: v.id, content_type: photo.contentType, size: photo.data.length,
          data: photo.data, uploaded_by: staff.username, created_at: ts
        }, { session });
      }
      await col('redemptions').insertOne({
        voucher_id: v.id, code: v.code, recipient_name: v.recipient_name,
        staff_user_id: staff.id, staff: staff.username,
        staff_code: staffCode(staff.id), staff_name: staff.full_name || staff.username,
        amount_cents: amountCents, balance_after_cents: newBalance, bill_number: bill, bill_amount_cents: billCents,
        remarks, bill_photo_id: photoId, idempotency_key: key, created_at: ts
      }, { session });
      await audit('redeemed', v.id, staff, {
        amount_cents: amountCents, balance_after_cents: newBalance, bill_number: bill, bill_amount_cents: billCents,
        ...(remarks ? { remarks } : {}), bill_photo: photoId ? 'attached' : 'none'
      }, session);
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

async function listVouchers({ status, q, source } = {}) {
  await expireOverdue();
  if (status && !STATUSES.includes(status)) throw new HttpError(400, 'Unknown status filter.');
  if (source && !SOURCES.includes(source)) throw new HttpError(400, 'Unknown type filter.');
  const filter = {};
  if (status) filter.status = status;
  if (source) filter.source = source;
  const re = searchRegex(q);
  if (re) filter.$or = ['code', 'recipient_name', 'recipient_email', 'buyer_name', 'buyer_email', 'created_by'].map((f) => ({ [f]: re }));
  const rows = await col('vouchers').find(filter, { projection: { _id: 0 } }).sort({ id: -1 }).limit(500).toArray();
  return rows.map(adminView);
}

async function getAudit(limit = 200, q = '') {
  const filter = {};
  const re = searchRegex(q);
  if (re) filter.$or = [{ actor: re }, { actor_role: re }, { action: re }];
  const entries = await col('audit_log').find(filter).sort({ created_at: -1, _id: -1 }).limit(limit).toArray();
  const roles = await roleMap(entries.map((a) => a.actor));
  const ids = [...new Set(entries.map((a) => a.voucher_id).filter((x) => x != null))];
  const codes = {};
  if (ids.length) {
    const vs = await col('vouchers').find({ id: { $in: ids } }, { projection: { _id: 0, id: 1, code: 1 } }).toArray();
    vs.forEach((v) => { codes[v.id] = v.code || null; });
  }
  return entries.map((a) => ({ ...auditView(a, roles), code: a.voucher_id != null ? (codes[a.voucher_id] || null) : null }));
}

// Everything about one voucher for the admin detail panel.
async function getAdminVoucherDetail(id) {
  await expireOverdue();
  const v = await getVoucherRow(id);
  if (!v) throw new HttpError(404, 'Voucher not found.');
  await addStatusReason(v);
  const orders = await col('payment_orders').find({ voucher_id: v.id }).sort({ created_at: 1 }).toArray();
  const audits = await col('audit_log').find({ voucher_id: v.id }).sort({ created_at: -1, _id: -1 }).toArray();
  const roles = await roleMap(audits.map((a) => a.actor));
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
    audit: audits.map((a) => auditView(a, roles))
  };
}

async function recentRedemptions({ limit = 50, staffId = null, q = '' } = {}) {
  const filter = {};
  if (staffId) filter.staff_user_id = staffId;
  const re = searchRegex(q);
  if (re) filter.$or = [{ code: re }, { recipient_name: re }, { staff: re }, { staff_name: re }, { staff_code: re }, { bill_number: re }, { remarks: re }];
  const rows = await col('redemptions').find(filter).sort({ created_at: -1, _id: -1 }).limit(limit).toArray();
  return rows.map((r) => ({
    ...redemptionView(r), id: String(r._id), voucher_id: r.voucher_id, code: r.code, recipient_name: r.recipient_name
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

async function summary({ withActivity = true } = {}) {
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
    promo: await totals('vouchers', { source: 'promo' }, 'amount_cents'),
    complimentary: await totals('vouchers', { source: 'complimentary' }, 'amount_cents'),
    // Free promo and complimentary vouchers, per person and type.
    complimentaryByIssuer: (await col('vouchers').aggregate([
      { $match: { source: { $in: ['promo', 'complimentary'] } } },
      { $group: { _id: { u: '$created_by', r: '$created_by_role', s: '$source' }, count: { $sum: 1 }, amount_cents: { $sum: '$amount_cents' }, last: { $max: '$created_at' } } },
      { $sort: { amount_cents: -1 } }
    ]).toArray()).map((r) => ({
      created_by: r._id.u || null, created_by_role: r._id.r || null, voucher_type: TYPE_LABELS[r._id.s] || r._id.s,
      count: r.count, amount_cents: r.amount_cents, last_at: r.last
    })),
    today: await redemptionTotals(sgtStartOfToday()),
    recentActivity: withActivity ? await getAudit(8) : null
  };
}

/* ---------- Admin actions ---------- */

async function cancelVoucher(id, { reason, actor }) {
  const note = text(reason, 'Reason', { max: 200 });
  return tx(async (session) => {
    const v = await getVoucherRow(id, session);
    if (!v) throw new HttpError(404, 'Voucher not found.');
    if (!REDEEMABLE.includes(v.status)) throw new HttpError(409, 'Only active or partially redeemed vouchers can be cancelled.');
    await col('vouchers').updateOne({ id: v.id }, { $set: { status: 'cancelled', status_reason: note, updated_at: nowIso() } }, { session });
    await audit('cancelled', v.id, actor, { reason: note, balance_cents_at_cancel: v.balance_cents }, session);
    return adminView(await getVoucherRow(id, session));
  });
}

// Undo a void (admin only). The balance kept at the time of the void becomes usable again,
// unless the voucher has expired in the meantime. Refunds cannot be undone: money has left the business.
async function restoreVoucher(id, { reason, actor }) {
  const note = text(reason, 'Reason', { max: 200 });
  return tx(async (session) => {
    const v = await getVoucherRow(id, session);
    if (!v) throw new HttpError(404, 'Voucher not found.');
    if (v.status !== 'cancelled') throw new HttpError(409, 'Only voided (cancelled) vouchers can be restored.');
    let status = v.balance_cents <= 0 ? 'fully_redeemed' : v.balance_cents === v.amount_cents ? 'active' : 'partially_redeemed';
    if (status !== 'fully_redeemed' && v.expires_at && v.expires_at < nowIso()) status = 'expired';
    await col('vouchers').updateOne({ id: v.id, status: 'cancelled' },
      { $set: { status, updated_at: nowIso() }, $unset: { status_reason: '' } }, { session });
    await audit('restored', v.id, actor, { reason: note, status_after: LABELS[status] || status }, session);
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
    await col('vouchers').updateOne({ id: v.id }, { $set: { status: 'refunded', status_reason: note, balance_cents: 0, updated_at: nowIso() } }, { session });
    await col('payment_orders').updateMany({ voucher_id: v.id, status: 'paid' }, { $set: { status: 'refunded' } }, { session });
    await audit('refunded', v.id, actor, { reason: note, amount_cents: v.amount_cents, provider_refund_called: false }, session);
    return adminView(await getVoucherRow(id, session));
  });
}

// Admin-issued voucher with no payment. Requires a reason or campaign reference for the audit trail.
// Free promo voucher from a promo type (campaign with fixed terms: face value, minimum spend, validity).
async function createPromoVoucher(input = {}, actor) {
  const type = await promos.getPromoType(Number(input.promoTypeId));
  if (!type) throw new HttpError(400, 'Choose a promo type.');
  if (!type.active) throw new HttpError(400, 'This promo type is switched off. Choose another one.');
  // Face value comes from the promo type; authorised staff may change it for one voucher.
  const amountCents = input.amount == null || input.amount === '' ? type.value_cents : toCents(input.amount);
  if (amountCents > 500000) throw new HttpError(400, 'Free promo vouchers are limited to SGD 5,000.');
  const recipientName = text(input.recipientName, 'Recipient name', { max: 80 });
  const recipientEmail = input.recipientEmail ? email(input.recipientEmail, "Recipient's email") : null;
  const reason = text(input.reason, 'Reason / reference', { max: 200 });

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
      id: voucherId, source: 'promo', status: 'pending_payment', amount_cents: amountCents, balance_cents: 0,
      currency: 'SGD', buyer_name: 'Sospiri', buyer_email: null, recipient_name: recipientName, recipient_email: recipientEmail,
      personal_message: '', reason, validity_days: type.validity_days, created_at: ts, updated_at: ts,
      created_by: actor.username, created_by_role: normalizeRole(actor.role),
      voucher_name: type.name, promo_type_id: type.id, min_spend_cents: type.min_spend_cents, code_prefix: type.prefix
    }, { session });
    await audit('promo_issued', voucherId, actor, {
      promo: type.name, amount_cents: amountCents, min_spend_cents: type.min_spend_cents, reason
    }, session);
    const issued = await issueVoucher(voucherId, actor, { expiresAt }, session);
    return { id: voucherId, token: issued.token };
  });

  const row = await getVoucherRow(id);
  if (recipientEmail) await sendEmails(row, token);
  return { voucher: adminView(row), token, emailed: Boolean(recipientEmail) };
}

/*
 * Complimentary voucher: a one-off goodwill gesture to one guest (service recovery, VIP, partner...).
 * Custom value, no minimum spend, default validity unless an expiry date is chosen. A reason is required.
 */
async function createComplimentary(input = {}, actor) {
  const amountCents = toCents(input.amount);
  if (amountCents > 500000) throw new HttpError(400, 'Complimentary vouchers are limited to SGD 5,000.');
  const recipientName = text(input.recipientName, 'Guest name', { max: 80 });
  const recipientEmail = input.recipientEmail ? email(input.recipientEmail, "Guest's email") : null;
  const reason = text(input.reason, 'Reason', { max: 200 });
  const name = text(input.voucherName, 'Voucher name', { max: 60, required: false }) || COMPLIMENTARY_NAME;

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
      personal_message: '', reason, validity_days: null, created_at: ts, updated_at: ts,
      created_by: actor.username, created_by_role: normalizeRole(actor.role),
      voucher_name: name, min_spend_cents: 0, code_prefix: CODE_PREFIXES.complimentary
    }, { session });
    await audit('complimentary_created', voucherId, actor, { name, amount_cents: amountCents, reason }, session);
    const issued = await issueVoucher(voucherId, actor, { expiresAt }, session);
    return { id: voucherId, token: issued.token };
  });

  const row = await getVoucherRow(id);
  if (recipientEmail) await sendEmails(row, token);
  return { voucher: adminView(row), token, emailed: Boolean(recipientEmail) };
}

/*
 * Amend a voucher: expiry date and/or recipient details. A reason is required and the old and new values
 * go to the audit log. Moving the expiry of an expired voucher into the future makes it usable again.
 */
async function amendVoucher(id, input = {}, actor) {
  const reason = text(input.reason, 'Reason', { max: 200 });
  return tx(async (session) => {
    const v = await getVoucherRow(id, session);
    if (!v) throw new HttpError(404, 'Voucher not found.');
    const status = effectiveStatus(v);
    if (![...REDEEMABLE, 'expired'].includes(status)) {
      throw new HttpError(409, `Only active, partially redeemed or expired vouchers can be amended (status: ${LABELS[status] || status}).`);
    }
    const set = {};
    const changes = {};
    if (input.expiresOn != null && input.expiresOn !== '') {
      if (!DATE_RE.test(String(input.expiresOn))) throw new HttpError(400, 'Expiry date must be in YYYY-MM-DD format.');
      const exp = new Date(`${input.expiresOn}T23:59:59+08:00`).toISOString();
      if (Number.isNaN(Date.parse(exp)) || Date.parse(exp) <= Date.now()) throw new HttpError(400, 'Expiry date must be in the future.');
      if (exp !== v.expires_at) {
        set.expires_at = exp;
        changes.expires = { from: v.expires_at || null, to: exp };
        if (status === 'expired') {
          set.status = v.balance_cents === v.amount_cents ? 'active' : 'partially_redeemed';
          changes.status = { from: 'expired', to: set.status };
        }
      }
    }
    if (input.recipientName != null) {
      const name = text(input.recipientName, 'Recipient name', { max: 80 });
      if (name !== v.recipient_name) { set.recipient_name = name; changes.recipient_name = { from: v.recipient_name, to: name }; }
    }
    if (input.recipientEmail != null) {
      const mail = input.recipientEmail === '' ? null : email(input.recipientEmail, "Recipient's email");
      if (mail !== (v.recipient_email || null)) { set.recipient_email = mail; changes.recipient_email = { from: v.recipient_email || null, to: mail }; }
    }
    if (!Object.keys(set).length) throw new HttpError(400, 'Nothing was changed.');
    set.updated_at = nowIso();
    await col('vouchers').updateOne({ id: v.id }, { $set: set }, { session });
    const flat = { reason };
    Object.keys(changes).forEach((k) => { flat[k] = `${changes[k].from || '\u2014'} \u2192 ${changes[k].to || '\u2014'}`; });
    await audit('amended', v.id, actor, flat, session);
    return adminView(await getVoucherRow(id, session));
  });
}

/* ---------- Reports and CSV export (finance reconciliation) ---------- */

const MAX_EXPORT_ROWS = 20000;
const ROLE_NAMES = require('./roles').LABELS;

// "from" and "to" are Singapore dates (YYYY-MM-DD), both included. Returns ISO bounds [start, end).
function dateRange(from, to) {
  if (!DATE_RE.test(String(from || '')) || !DATE_RE.test(String(to || ''))) {
    throw new HttpError(400, 'Choose a start and end date.');
  }
  const start = new Date(`${from}T00:00:00+08:00`);
  const end = new Date(Date.parse(`${to}T00:00:00+08:00`) + 86400000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw new HttpError(400, 'The end date must be on or after the start date.');
  }
  return { start: start.toISOString(), end: end.toISOString() };
}

// Singapore time, as "2026-12-29 14:05" (Excel reads it as a date).
function sgt(iso) {
  return iso ? new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : '';
}
const sgd = (cents) => (cents == null ? '' : (cents / 100).toFixed(2));

// One CSV cell. Text that starts with = + - @ is prefixed with ' so Excel never runs it as a formula.
function cell(value, isNumber) {
  let s = value == null ? '' : String(value);
  if (!isNumber && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
// rows: arrays of values; numeric: column indexes that hold numbers. Starts with a BOM so Excel reads UTF-8.
function toCsv(header, rows, numeric = []) {
  const lines = [header.map((h) => cell(h)).join(',')];
  rows.forEach((r) => lines.push(r.map((v, i) => cell(v, numeric.includes(i))).join(',')));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

// "John Tan (john@example.com)"
function customer(v) {
  const name = v.recipient_name || '';
  return v.recipient_email ? `${name} (${v.recipient_email})` : name;
}
const ymd = (iso) => sgt(iso).slice(0, 10); // YYYY-MM-DD in Singapore time

// Vouchers issued in the period. The first 9 columns match the redemption export, so finance can match them up.
async function vouchersTable({ from, to, status }) {
  await expireOverdue();
  const { start, end } = dateRange(from, to);
  if (status && !STATUSES.includes(status)) throw new HttpError(400, 'Unknown status filter.');
  const filter = { issued_at: { $gte: start, $lt: end } };
  if (status) filter.status = status;
  const vs = await col('vouchers').find(filter, { projection: { _id: 0, token_hash: 0, token_enc: 0 } })
    .sort({ issued_at: 1 }).limit(MAX_EXPORT_ROWS + 1).toArray();
  if (vs.length > MAX_EXPORT_ROWS) throw new HttpError(400, 'Too many vouchers in this range. Please choose a shorter period.');
  const ids = vs.map((v) => v.id);
  const redeemed = {};
  (await col('redemptions').aggregate([
    { $match: { voucher_id: { $in: ids } } },
    { $group: { _id: '$voucher_id', cents: { $sum: '$amount_cents' }, count: { $sum: 1 }, last: { $max: '$created_at' } } }
  ]).toArray()).forEach((r) => { redeemed[r._id] = r; });
  const orders = {};
  (await col('payment_orders').find({ voucher_id: { $in: ids }, status: { $in: ['paid', 'refunded'] } }).toArray())
    .forEach((o) => { orders[o.voucher_id] = o; });

  const header = ['Voucher Code / Serial No.', 'Voucher Name / Campaign', 'Voucher Type', 'Status', 'Face Value (SGD)',
    'Min. Spend Requirement (SGD)', 'Issue Date', 'Expiry Date', 'Customer Name / Email',
    'Redeemed (SGD)', 'Balance (SGD)', 'Redemptions', 'Last Redeemed', 'Issued By', 'Issued By Role',
    'Reason / Reference', 'Void / Refund Reason', 'Buyer Name', 'Buyer Email', 'Payment Reference'];
  const rows = vs.map((v) => {
    const r = redeemed[v.id] || { cents: 0, count: 0, last: null };
    const o = orders[v.id];
    const promo = staffIssued(v);
    return [v.code, voucherName(v), TYPE_LABELS[v.source] || v.source, LABELS[effectiveStatus(v)] || v.status,
      sgd(v.amount_cents), sgd(v.min_spend_cents || 0), ymd(v.issued_at), ymd(v.expires_at), customer(v),
      sgd(r.cents), sgd(v.balance_cents), r.count, sgt(r.last),
      promo ? v.created_by || '' : 'Customer (online purchase)', promo ? ROLE_NAMES[v.created_by_role] || '' : '',
      v.reason || '', v.status_reason || '', promo ? '' : v.buyer_name || '', promo ? '' : v.buyer_email || '', o ? o._id : ''];
  });
  return { sheetName: 'Vouchers issued', header, rows, money: [4, 5, 9, 10], ints: [11] };
}

/*
 * Redemption reconciliation export. Columns 1-14 are exactly the outlet/finance specification;
 * the last three add what finance also needs to reconcile (amount taken off the bill, balance left, photo).
 */
async function redemptionsTable({ from, to }) {
  const { start, end } = dateRange(from, to);
  const rs = await col('redemptions').find({ created_at: { $gte: start, $lt: end } })
    .sort({ created_at: 1 }).limit(MAX_EXPORT_ROWS + 1).toArray();
  if (rs.length > MAX_EXPORT_ROWS) throw new HttpError(400, 'Too many redemptions in this range. Please choose a shorter period.');
  const vouchers = {};
  (await col('vouchers').find({ id: { $in: [...new Set(rs.map((r) => r.voucher_id))] } },
    { projection: { _id: 0, token_hash: 0, token_enc: 0 } }).toArray())
    .forEach((v) => { vouchers[v.id] = v; });

  const header = ['Voucher Code / Serial No.', 'Voucher Name / Campaign', 'Voucher Type', 'Status', 'Face Value (SGD)',
    'Min. Spend Requirement (SGD)', 'Issue Date', 'Expiry Date', 'Customer Name / Email', 'Redemption Date & Time',
    'POS Receipt / Check No.', 'Bill Amount (SGD)', 'Redeemed By (Staff Name / ID)', 'Remarks / Notes',
    'Voucher Amount Applied (SGD)', 'Balance After (SGD)', 'Bill Photo'];
  const rows = rs.map((r) => {
    const v = vouchers[r.voucher_id] || { recipient_name: r.recipient_name };
    // Status right after this redemption: fully used, or balance left.
    const status = r.balance_after_cents === 0 ? LABELS.fully_redeemed : LABELS.partially_redeemed;
    return [r.code, voucherName(v), TYPE_LABELS[v.source] || '', status, sgd(v.amount_cents), sgd(v.min_spend_cents || 0),
      ymd(v.issued_at), ymd(v.expires_at), customer(v), sgt(r.created_at),
      r.bill_number || '', r.bill_amount_cents == null ? '' : sgd(r.bill_amount_cents), redeemedBy(r), r.remarks || '',
      sgd(r.amount_cents), sgd(r.balance_after_cents),
      r.bill_photo_id ? `${config.publicBaseUrl}/api/admin/bill-photos/${r.bill_photo_id}` : ''];
  });
  return { sheetName: 'Redemptions', header, rows, money: [4, 5, 11, 14, 15], ints: [] };
}

// The same tables as CSV (opens anywhere) or as a real Excel workbook (.xlsx).
const asCsv = (t) => toCsv(t.header, t.rows, [...t.money, ...t.ints]);
const exportVouchersCsv = async (q) => asCsv(await vouchersTable(q));
const exportRedemptionsCsv = async (q) => asCsv(await redemptionsTable(q));
const exportVouchersXlsx = async (q) => toXlsx(await vouchersTable(q));
const exportRedemptionsXlsx = async (q) => toXlsx(await redemptionsTable(q));

// Every export is recorded, so finance can see who downloaded which records and when.
async function logExport(kind, q, actor) {
  await audit('exported', null, actor, { report: kind, format: q.format || 'csv', from: q.from, to: q.to, ...(q.status ? { status: q.status } : {}) });
}

// Totals for a date range, shown above the download buttons.
async function reportSummary({ from, to }) {
  await expireOverdue();
  const { start, end } = dateRange(from, to);
  const inRange = { $gte: start, $lt: end };
  const actions = {};
  (await col('audit_log').aggregate([
    { $match: { created_at: inRange, action: { $in: ['cancelled', 'refunded'] } } },
    { $group: { _id: '$action', count: { $sum: 1 } } }
  ]).toArray()).forEach((a) => { actions[a._id] = a.count; });
  return {
    purchased: await totals('vouchers', { source: 'purchase', issued_at: inRange }, 'amount_cents'),
    promo: await totals('vouchers', { source: 'promo', issued_at: inRange }, 'amount_cents'),
    complimentary: await totals('vouchers', { source: 'complimentary', issued_at: inRange }, 'amount_cents'),
    redeemed: await totals('redemptions', { created_at: inRange }, 'amount_cents'),
    withoutBill: (await totals('redemptions', { created_at: inRange, bill_number: { $in: [null, ''] } }, 'amount_cents')).count,
    cancelled: actions.cancelled || 0,
    refunded: actions.refunded || 0
  };
}

module.exports = {
  STATUSES, getSettings, settingsView, addDenominations, updateDenominations, removeDenominations,
  setDefaultValidity, createPurchase, completeSimulatedPayment,
  getPublicByToken, getStaffView, voucherLink, redeem, listVouchers, summary, getAudit,
  getAdminVoucherDetail, recentRedemptions, staffOverview,
  cancelVoucher, restoreVoucher, refundVoucher, createPromoVoucher, createComplimentary, amendVoucher, toCents, money,
  getRedemptionRules, setRedemptionRules, getBillPhoto, exportVouchersCsv, exportRedemptionsCsv, exportVouchersXlsx, exportRedemptionsXlsx, reportSummary, logExport
};
