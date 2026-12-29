'use strict';
const { MongoClient } = require('mongodb');
const config = require('./config');

/*
 * MongoDB (Atlas free tier works). Collections:
 *   settings        { _id: 'denominations' | 'validity_days', value }
 *   counters        { _id: name, seq }                 -> readable numeric ids (voucher #12, staff #3)
 *   staff_users     { id, username, password_hash, role, active, created_at }
 *   sessions        { _id: sha256(token), user_id, expires_at: Date }   (TTL index removes expired ones)
 *   vouchers        { id, code?, token_hash?, source, status, amount_cents, balance_cents, ... }
 *   payment_orders  { _id: orderId, voucher_id, amount_cents, provider, status, created_at, completed_at }
 *   redemptions     { voucher_id, code, recipient_name, staff_user_id, staff, amount_cents, balance_after_cents,
 *                     bill_number, bill_photo_id, idempotency_key, created_at }
 *   promo_types     { id, name, prefix, value_cents, min_spend_cents, validity_days, active, created_by, created_at }
 *   bill_photos     { _id: uuid, voucher_id, content_type, size, data: Binary, uploaded_by, created_at }
 *   audit_log       { created_at, action, voucher_id, actor, details }
 * staff_users.role: operations | marketing | finance | admin (see roles.js).
 * Multi-step changes (payment + issue, redemption, cancel, refund...) run in transactions.
 */

const DEFAULT_DENOMINATIONS = [5000, 10000, 15000, 20000, 25000, 50000];

let client = null;
let database = null;

function col(name) {
  if (!database) throw new Error('Database not connected yet.');
  return database.collection(name);
}

async function connect() {
  if (database) return database;
  if (!config.mongoUri) {
    throw new Error('MONGODB_URI is not set. Add your MongoDB Atlas connection string to server/.env (see .env.example).');
  }
  client = new MongoClient(config.mongoUri, { maxPoolSize: 10 });
  await client.connect();
  database = client.db(config.mongoDb);
  await ensureSetup();
  return database;
}

async function close() {
  if (client) await client.close();
  client = null;
  database = null;
}

// Indexes and default data. Safe to run on every start.
async function ensureSetup() {
  // Unique indexes are the last line of defence against duplicate codes, tokens and double-counted redemptions.
  await col('vouchers').createIndex({ id: 1 }, { unique: true });
  await col('vouchers').createIndex({ code: 1 }, { unique: true, partialFilterExpression: { code: { $type: 'string' } } });
  await col('vouchers').createIndex({ token_hash: 1 }, { unique: true, partialFilterExpression: { token_hash: { $type: 'string' } } });
  await col('vouchers').createIndex({ status: 1 });
  await col('staff_users').createIndex({ username: 1 }, { unique: true });
  await col('staff_users').createIndex({ id: 1 }, { unique: true });
  await col('sessions').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 });
  await col('redemptions').createIndex({ idempotency_key: 1 }, { unique: true });
  await col('redemptions').createIndex({ voucher_id: 1 });
  await col('redemptions').createIndex({ created_at: -1 });
  await col('redemptions').createIndex({ bill_number: 1 });
  await col('bill_photos').createIndex({ voucher_id: 1 });
  await col('promo_types').createIndex({ id: 1 }, { unique: true });
  await col('promo_types').createIndex({ prefix: 1 }, { unique: true });
  // "staff" was renamed to "operations" when roles were added.
  await col('staff_users').updateMany({ role: 'staff' }, { $set: { role: 'operations' } });
  // Vouchers issued from a promo type are "promo" (Free Promo); "complimentary" is a one-off goodwill voucher.
  await col('vouchers').updateMany({ source: 'complimentary', promo_type_id: { $type: 'number' } }, { $set: { source: 'promo' } });
  // Older staff-issued vouchers: record who issued them, taken from the audit log (role = their current role).
  const missing = await col('vouchers').find({ source: { $in: ['complimentary', 'promo'] }, created_by: { $exists: false } }, { projection: { _id: 0, id: 1 } }).toArray();
  for (const m of missing) {
    const a = await col('audit_log').findOne({ action: 'complimentary_created', voucher_id: m.id });
    const u = a ? await col('staff_users').findOne({ username: a.actor }) : null;
    await col('vouchers').updateOne({ id: m.id }, { $set: { created_by: a ? a.actor : null, created_by_role: u ? (u.role === 'staff' ? 'operations' : u.role) : null } });
  }
  await col('payment_orders').createIndex({ voucher_id: 1 });
  await col('audit_log').createIndex({ voucher_id: 1 });
  await col('audit_log').createIndex({ created_at: -1 });

  await col('settings').updateOne({ _id: 'validity_days' }, { $setOnInsert: { value: 365 } }, { upsert: true });
  await col('settings').updateOne(
    { _id: 'denominations' },
    { $setOnInsert: { value: DEFAULT_DENOMINATIONS.map((c) => ({ amount_cents: c, validity_days: 365, active: true })) } },
    { upsert: true }
  );
  // Create counters up front so they are never created inside a transaction.
  for (const name of ['vouchers', 'staff_users', 'promo_types']) {
    await col('counters').updateOne({ _id: name }, { $setOnInsert: { seq: 0 } }, { upsert: true });
  }
}

// Next readable numeric id for a collection.
async function nextId(name, session) {
  const doc = await col('counters').findOneAndUpdate(
    { _id: name }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after', session }
  );
  return doc.seq;
}

/*
 * Runs fn(session) in a transaction and returns its result. MongoDB may retry fn on a write conflict
 * (for example two staff redeeming the same voucher at once); the retry re-reads fresh data.
 * Every database call inside fn must pass { session }, and calls must be sequential (no Promise.all).
 */
async function tx(fn) {
  const session = client.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await fn(session); });
    return result;
  } finally {
    await session.endSession();
  }
}

module.exports = { connect, close, col, nextId, tx };
