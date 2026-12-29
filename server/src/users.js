'use strict';
/*
 * Staff accounts, managed by admins from the admin dashboard. Every change is written to the audit log.
 * An admin cannot disable, demote or delete their own account, and the last active admin is always kept,
 * so nobody can lock the business out of its own system.
 */
const { col, tx, nextId } = require('./db');
const { HttpError } = require('./http');
const { hashPassword, staffCode } = require('./security');
const { ROLES, normalizeRole } = require('./roles');

const nowIso = () => new Date().toISOString();

function username(value) {
  const s = String(value || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(s)) {
    throw new HttpError(400, 'Username must be 3-32 characters: letters, numbers, dot, dash or underscore.');
  }
  return s;
}
function role(value) {
  const r = normalizeRole(String(value || ''));
  if (!ROLES.includes(r)) throw new HttpError(400, 'Choose a role: ' + ROLES.join(', ') + '.');
  return r;
}
function password(value) {
  const s = String(value || '');
  if (s.length < 10 || s.length > 200) throw new HttpError(400, 'Password must be at least 10 characters.');
  return s;
}

function fullName(value) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s.length > 60) throw new HttpError(400, 'Full name must be 60 characters or fewer.');
  return s;
}

function view(u) {
  return {
    id: u.id, staff_code: staffCode(u.id), username: u.username, full_name: u.full_name || '',
    role: normalizeRole(u.role), active: u.active !== false, created_at: u.created_at || null
  };
}

async function audit(action, actor, details, session) {
  await col('audit_log').insertOne({
    created_at: nowIso(), action, voucher_id: null, actor: actor.username, actor_role: normalizeRole(actor.role), details
  }, { session });
}

async function listUsers() {
  const rows = await col('staff_users').find({ deleted: { $ne: true } }, { projection: { _id: 0, password_hash: 0 } }).sort({ username: 1 }).toArray();
  return rows.map(view);
}

async function createUser(input = {}, actor) {
  const name = username(input.username);
  const r = role(input.role);
  const hash = hashPassword(password(input.password));
  return tx(async (session) => {
    if (await col('staff_users').findOne({ username: name }, { session })) throw new HttpError(409, 'That username is already taken.');
    const user = {
      id: await nextId('staff_users', session), username: name, full_name: fullName(input.fullName),
      password_hash: hash, role: r, active: true, created_at: nowIso()
    };
    await col('staff_users').insertOne(user, { session });
    await audit('user_created', actor, { user: name, role: r }, session);
    return view(user);
  });
}

// Changes role, active flag and/or password. Disabling or a new password signs the user out everywhere.
async function updateUser(id, input = {}, actor) {
  const set = {};
  if (input.role != null) set.role = role(input.role);
  if (input.active != null) {
    if (typeof input.active !== 'boolean') throw new HttpError(400, 'Invalid active value.');
    set.active = input.active;
  }
  if (input.password != null && input.password !== '') set.password_hash = hashPassword(password(input.password));
  if (input.fullName != null) set.full_name = fullName(input.fullName);
  if (!Object.keys(set).length) throw new HttpError(400, 'Nothing to change.');

  return tx(async (session) => {
    const u = await col('staff_users').findOne({ id, deleted: { $ne: true } }, { session });
    if (!u) throw new HttpError(404, 'User not found.');
    const self = u.id === actor.id;
    if (self && (set.active === false || (set.role && set.role !== 'admin'))) {
      throw new HttpError(409, 'You cannot disable your own account or remove your own admin access.');
    }
    const losesAdmin = normalizeRole(u.role) === 'admin' && u.active !== false && (set.active === false || (set.role && set.role !== 'admin'));
    if (losesAdmin && (await col('staff_users').countDocuments({ role: 'admin', active: true }, { session })) <= 1) {
      throw new HttpError(409, 'This is the last active admin. Make another admin first.');
    }
    await col('staff_users').updateOne({ id }, { $set: set }, { session });
    if (set.active === false || set.password_hash) await col('sessions').deleteMany({ user_id: id }, { session });

    const details = { user: u.username };
    if (set.role && set.role !== normalizeRole(u.role)) details.role = `${normalizeRole(u.role)} \u2192 ${set.role}`;
    if (set.active != null && set.active !== (u.active !== false)) details.access = set.active ? 'enabled' : 'disabled';
    if (set.password_hash) details.password = 'reset';
    if (set.full_name != null && set.full_name !== (u.full_name || '')) details.full_name = set.full_name || '(removed)';
    await audit('user_updated', actor, details, session);
    return view(await col('staff_users').findOne({ id }, { session }));
  });
}

/*
 * Deletes an account. The record is kept, hidden and unable to sign in, so redemptions, vouchers and the
 * audit log still show who did what (name, staff ID and role). Its username stays reserved for the same reason.
 */
async function deleteUser(id, actor) {
  return tx(async (session) => {
    const u = await col('staff_users').findOne({ id, deleted: { $ne: true } }, { session });
    if (!u) throw new HttpError(404, 'User not found.');
    if (u.id === actor.id) throw new HttpError(409, 'You cannot delete your own account.');
    if (normalizeRole(u.role) === 'admin' && u.active !== false &&
        (await col('staff_users').countDocuments({ role: 'admin', active: true, deleted: { $ne: true } }, { session })) <= 1) {
      throw new HttpError(409, 'This is the last active admin. Make another admin first.');
    }
    await col('staff_users').updateOne({ id }, {
      $set: { deleted: true, active: false, deleted_at: nowIso(), deleted_by: actor.username },
      $unset: { password_hash: '' }
    }, { session });
    await col('sessions').deleteMany({ user_id: id }, { session });
    await audit('user_deleted', actor, { user: u.username, role: normalizeRole(u.role), name: u.full_name || '' }, session);
    return { id, username: u.username };
  });
}

module.exports = { listUsers, createUser, updateUser, deleteUser };
