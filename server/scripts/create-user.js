'use strict';
// Usage (PowerShell):
//   $env:STAFF_PASSWORD="a-long-password"; npm run create-user -- <username> <operations|marketing|finance|admin>
// After the first admin exists, manage accounts from the admin dashboard (Users).
// The password is read from the environment so it does not appear in command arguments.
const { connect, close, col, nextId } = require('../src/db');
const { hashPassword } = require('../src/security');
const { ROLES, normalizeRole } = require('../src/roles');

const [rawName, rawRole] = process.argv.slice(2);
const role = normalizeRole(rawRole);
const password = process.env.STAFF_PASSWORD || '';

if (!rawName || !ROLES.includes(role)) {
  console.error(`Usage: npm run create-user -- <username> <${ROLES.join('|')}>  (set STAFF_PASSWORD first)`);
  process.exit(1);
}
if (password.length < 10) {
  console.error('STAFF_PASSWORD must be at least 10 characters.');
  process.exit(1);
}

(async () => {
  const username = rawName.trim().toLowerCase();
  await connect();
  const users = col('staff_users');
  const fields = { password_hash: hashPassword(password), role, active: true };
  const existing = await users.findOne({ username });
  if (existing) {
    await users.updateOne({ username }, { $set: fields });
  } else {
    await users.insertOne({ id: await nextId('staff_users'), username, ...fields, created_at: new Date().toISOString() });
  }
  console.log(`Saved ${role} user "${username}".`);
  await close();
})().catch(async (err) => {
  console.error('Could not save user:', err.message);
  await close().catch(() => {});
  process.exit(1);
});
