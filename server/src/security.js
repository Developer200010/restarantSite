'use strict';
const crypto = require('crypto');
const { col } = require('./db');
const config = require('./config');
const { normalizeRole, permissionsFor, can, LABELS: ROLE_LABELS } = require('./roles');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const SESSION_MS = 8 * 60 * 60 * 1000;
const SESSION_SECONDS = SESSION_MS / 1000;

// Voucher code / serial no., e.g. BDAY-2026-7KQ2M9 (prefix of the voucher type, year of issue, 6 random characters).
// Not secret, but random so codes cannot be guessed. Older vouchers keep their SOSP-XXXX-XXXX codes.
function newCode(prefix = 'GIFT', year = new Date(Date.now() + 8 * 3600000).getUTCFullYear()) {
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return `${prefix}-${year}-${s}`;
}

// Staff ID shown in records, e.g. STF-104 (from the account's number).
function staffCode(id) {
  return 'STF-' + String(id).padStart(3, '0');
}

// Secret token (192 bits). Only its SHA-256 hash is stored. It lives in the QR code and voucher link.
function newToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

/*
 * Reversible encryption of the voucher token (AES-256-GCM), so the customer link can be shown again
 * to staff/admin. Lookups still use only the SHA-256 hash. Returns null when VOUCHER_LINK_SECRET is unset.
 */
function linkKey() {
  return config.linkSecret ? crypto.createHash('sha256').update('sospiri-link:' + config.linkSecret).digest() : null;
}
function sealToken(token) {
  const key = linkKey();
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(token), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}
function openToken(sealed) {
  const key = linkKey();
  const parts = String(sealed || '').split('.');
  if (!key || parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64url'));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
  } catch (e) {
    return null; // wrong secret or tampered value
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const expected = Buffer.from(parts[2], 'base64');
  const actual = crypto.scryptSync(String(password), Buffer.from(parts[1], 'base64'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

async function createSession(userId) {
  const token = newToken();
  await col('sessions').insertOne({ _id: sha256(token), user_id: userId, expires_at: new Date(Date.now() + SESSION_MS) });
  return token;
}

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function sessionCookie(value, maxAgeSeconds) {
  return `sid=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${config.cookieSecure ? '; Secure' : ''}`;
}

async function endSession(req) {
  const token = readCookie(req, 'sid');
  if (token) await col('sessions').deleteOne({ _id: sha256(token) });
}

async function currentUser(req) {
  const token = readCookie(req, 'sid');
  if (!token) return null;
  const session = await col('sessions').findOne({ _id: sha256(token), expires_at: { $gt: new Date() } });
  if (!session) return null;
  const user = await col('staff_users').findOne({ id: session.user_id, active: true }, { projection: { _id: 0, id: 1, username: 1, full_name: 1, role: 1 } });
  if (!user) return null;
  user.role = normalizeRole(user.role);
  return user;
}

// Public description of a signed-in user, with what they may do (used by both dashboards).
function userInfo(user) {
  const role = normalizeRole(user.role);
  return {
    username: user.username, fullName: user.full_name || '', staffCode: user.id ? staffCode(user.id) : '',
    role, roleLabel: ROLE_LABELS[role] || role, permissions: permissionsFor(role)
  };
}

function requireStaff(req, res, next) {
  currentUser(req).then((user) => {
    if (!user) return res.status(401).json({ error: 'Please sign in to continue.' });
    req.user = user;
    next();
  }).catch(next);
}

// Signed in AND the role has this permission (any of them, when several are given).
function requirePermission(...perms) {
  return (req, res, next) => {
    requireStaff(req, res, (err) => {
      if (err) return next(err);
      if (!perms.some((p) => can(req.user, p))) {
        return res.status(403).json({ error: 'Your account does not have permission for this action.' });
      }
      next();
    });
  };
}

const requireAdmin = requirePermission('users.manage');

// Simple in-memory limiter. Fine for one server process; use a shared store when scaling out.
function rateLimit({ windowMs, max, keyFn }) {
  const hits = new Map();
  return (req, res, next) => {
    const key = keyFn(req);
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      return res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again.' });
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

module.exports = {
  newCode, staffCode, newToken, sha256, sealToken, openToken, hashPassword, verifyPassword,
  createSession, sessionCookie, endSession, currentUser, userInfo,
  requireStaff, requirePermission, requireAdmin, rateLimit, SESSION_SECONDS
};
