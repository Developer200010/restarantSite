'use strict';
/*
 * Roles and what each may do. The server checks these on every request; the dashboards only use them
 * to hide buttons and pages. Change a role here and it applies everywhere (no other code to touch).
 *   operations : restaurant floor staff (staff portal: look up and redeem)
 *   marketing  : manages promo types, issues free promo vouchers and complimentary (goodwill) vouchers
 *   finance    : records, exports, customer links, void, refund, amend
 *   admin      : everything, including undoing a void, settings and user accounts
 * "staff" is the old name of "operations" and is treated the same.
 */
const PERMISSIONS = {
  operations: ['redeem', 'vouchers.link'],
  marketing: ['vouchers.view', 'vouchers.link', 'promo.issue', 'complimentary.issue', 'promos.manage'],
  finance: ['vouchers.view', 'vouchers.link', 'redemptions.view', 'vouchers.void', 'vouchers.refund', 'vouchers.amend', 'reports.export', 'audit.view'],
  admin: [
    'redeem', 'vouchers.view', 'vouchers.link', 'redemptions.view', 'promo.issue', 'complimentary.issue', 'promos.manage', 'vouchers.void', 'vouchers.restore',
    'vouchers.refund', 'vouchers.amend', 'reports.export', 'audit.view', 'settings.manage', 'users.manage'
  ]
};
const ROLES = Object.keys(PERMISSIONS);
const LABELS = { operations: 'Operations', marketing: 'Marketing', finance: 'Finance', admin: 'Admin' };

function normalizeRole(role) {
  return role === 'staff' ? 'operations' : role;
}

function permissionsFor(role) {
  return PERMISSIONS[normalizeRole(role)] || [];
}

function can(user, permission) {
  return Boolean(user) && permissionsFor(user.role).includes(permission);
}

module.exports = { ROLES, LABELS, PERMISSIONS, normalizeRole, permissionsFor, can };
