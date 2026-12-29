'use strict';
/*
 * Promo voucher types (Free Promo), e.g. "Birthday $50 Off": code prefix BDAY, face value SGD 50, minimum spend SGD 200.
 * Marketing and admin manage them. Each issued promo voucher keeps a copy of the name, value and minimum spend,
 * so changing a type later never changes vouchers already issued.
 */
const { col, tx, nextId } = require('./db');
const { HttpError } = require('./http');
const { normalizeRole } = require('./roles');

const nowIso = () => new Date().toISOString();
const RESERVED_PREFIXES = ['GIFT', 'SOSP', 'COMP', 'PROMO'];

function cents(value, label, { allowZero = false } = {}) {
  const n = typeof value === 'number' ? value : Number(String(value == null ? '' : value).trim());
  const c = Math.round(n * 100);
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0) || n > 50000 || Math.abs(c - n * 100) > 1e-6) {
    throw new HttpError(400, `${label}: enter an amount in SGD (up to 2 decimal places).`);
  }
  return c;
}
function name(value) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) throw new HttpError(400, 'Voucher name / campaign is required.');
  if (s.length > 60) throw new HttpError(400, 'Voucher name / campaign must be 60 characters or fewer.');
  return s;
}
function prefix(value) {
  const s = String(value || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,5}$/.test(s)) throw new HttpError(400, 'Code prefix: 2-6 letters or numbers, starting with a letter (e.g. BDAY).');
  if (RESERVED_PREFIXES.includes(s)) throw new HttpError(400, `The prefix ${s} is reserved. Choose another.`);
  return s;
}
function days(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 1825) throw new HttpError(400, 'Validity must be between 1 day and 5 years (1825 days).');
  return n;
}

function view(t) {
  return {
    id: t.id, name: t.name, prefix: t.prefix, value_cents: t.value_cents, min_spend_cents: t.min_spend_cents || 0,
    validity_days: t.validity_days, active: t.active !== false, created_by: t.created_by || null, created_at: t.created_at || null
  };
}

async function audit(action, actor, details, session) {
  await col('audit_log').insertOne({
    created_at: nowIso(), action, voucher_id: null, actor: actor.username, actor_role: normalizeRole(actor.role), details
  }, { session });
}

async function listPromoTypes({ activeOnly = false } = {}) {
  const rows = await col('promo_types').find(activeOnly ? { active: true } : {}, { projection: { _id: 0 } }).sort({ name: 1 }).toArray();
  return rows.map(view);
}

async function getPromoType(id, session) {
  const t = Number.isInteger(id) ? await col('promo_types').findOne({ id }, { session, projection: { _id: 0 } }) : null;
  return t ? view(t) : null;
}

async function createPromoType(input = {}, actor) {
  const t = {
    name: name(input.name), prefix: prefix(input.prefix),
    value_cents: cents(input.value, 'Face value'), min_spend_cents: cents(input.minSpend || 0, 'Minimum spend', { allowZero: true }),
    validity_days: days(input.validityDays), active: true, created_by: actor.username, created_at: nowIso()
  };
  return tx(async (session) => {
    if (await col('promo_types').findOne({ prefix: t.prefix }, { session })) throw new HttpError(409, `The prefix ${t.prefix} is already used by another promo.`);
    t.id = await nextId('promo_types', session);
    await col('promo_types').insertOne(t, { session });
    await audit('promo_type_created', actor, {
      name: t.name, prefix: t.prefix, value_cents: t.value_cents, min_spend_cents: t.min_spend_cents, validity_days: t.validity_days
    }, session);
    return view(t);
  });
}

// The prefix cannot change (it is part of codes already issued). Everything else can.
async function updatePromoType(id, input = {}, actor) {
  const set = {};
  if (input.name != null) set.name = name(input.name);
  if (input.value != null) set.value_cents = cents(input.value, 'Face value');
  if (input.minSpend != null) set.min_spend_cents = cents(input.minSpend, 'Minimum spend', { allowZero: true });
  if (input.validityDays != null) set.validity_days = days(input.validityDays);
  if (input.active != null) {
    if (typeof input.active !== 'boolean') throw new HttpError(400, 'Invalid active value.');
    set.active = input.active;
  }
  if (!Object.keys(set).length) throw new HttpError(400, 'Nothing to change.');
  return tx(async (session) => {
    const t = await col('promo_types').findOne({ id }, { session });
    if (!t) throw new HttpError(404, 'Promo type not found.');
    await col('promo_types').updateOne({ id }, { $set: set }, { session });
    const changes = { name: t.name };
    Object.keys(set).forEach((k) => { if (set[k] !== t[k]) changes[k] = set[k]; });
    await audit('promo_type_updated', actor, changes, session);
    return view(await col('promo_types').findOne({ id }, { session }));
  });
}

module.exports = { listPromoTypes, getPromoType, createPromoType, updatePromoType };
