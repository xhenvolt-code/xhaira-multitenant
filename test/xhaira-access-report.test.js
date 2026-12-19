import test from 'node:test';
import assert from 'node:assert/strict';
import { accessFor, MEMBER_ACTIONS } from '../scripts/xhaira-access-report.mjs';

// Role key sets as they exist before migration 1004 (no members.manage,
// accounts.manage or payments.* in the catalog), and the keys 1004 adds for
// each role from the legacy key it already holds.
const CARRIED_OVER = {
  'members.view': ['members.member.view', 'members.profile.view', 'members.photo.view', 'members.accounts.view',
    'members.accounts.statement.view', 'members.audit.view', 'members.settings.fields.view', 'members.settings.documents.view'],
  'members.create': ['members.member.create'],
  'loans.view': ['members.photo.view'],
  'accounts.view': ['members.photo.view'],
};
const afterMigration = (keys) => [...new Set([...keys, ...keys.flatMap((key) => CARRIED_OVER[key] || [])])];

const ROLES = {
  teller: ['members.view', 'members.create', 'accounts.view', 'finance.view'],
  loanOfficer: ['members.view', 'loans.view', 'loans.manage', 'loans.create'],
  viewer: ['members.view'],
  accountsOnly: ['accounts.view'],
  none: [],
};

for (const [name, keys] of Object.entries(ROLES)) {
  test(`${name}: migration 1004 changes no member access`, () => {
    const before = accessFor(keys);
    const after = accessFor(afterMigration(keys));
    assert.deepEqual(after.map((row) => row.after), before.map((row) => row.before));
    assert.deepEqual(before.filter((row) => row.changed), []);
  });
}

test('superadmin keeps every member action', () => {
  assert.ok(accessFor([], { isSuperadmin: true }).every((row) => row.before === true && row.after === true));
});

test('a granted key adds exactly its action', () => {
  const rows = accessFor(['members.view', 'members.photo.capture']);
  const changed = rows.filter((row) => row.changed).map((row) => row.action);
  assert.deepEqual(changed, ['Take member photo (camera)']);
  assert.equal(MEMBER_ACTIONS.length, rows.length);
});
