import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEffectivePermissions, can, decide, deserializeEffective, scopeFor, serializeEffective } from '../src/lib/authz/can.js';

const user = { id: 'u1', status: 'active' };

test('role grant allows the exact key and nothing else', () => {
  const effective = buildEffectivePermissions({ roleGrants: [{ key: 'members.photo.capture', scope: 'organization' }] });
  assert.equal(can(user, effective, 'members.photo.capture'), true);
  assert.equal(can(user, effective, 'members.photo.upload'), false);
});

test('explicit deny beats direct grant and role grant', () => {
  const effective = buildEffectivePermissions({
    roleGrants: [{ key: 'members.documents.download', scope: 'organization' }],
    overrides: [
      { key: 'members.documents.download', effect: 'grant', scope: 'organization' },
      { key: 'members.documents.download', effect: 'deny' },
    ],
  });
  assert.deepEqual(decide(user, effective, 'members.documents.download'), { allowed: false, scope: null, source: 'denied' });
});

test('direct grant is reported before role grant', () => {
  const effective = buildEffectivePermissions({
    roleGrants: [{ key: 'members.profile.update', scope: 'own' }],
    overrides: [{ key: 'members.profile.update', effect: 'grant', scope: 'organization' }],
  });
  assert.equal(decide(user, effective, 'members.profile.update').source, 'direct');
});

test('expired overrides are ignored', () => {
  const effective = buildEffectivePermissions({
    overrides: [{ key: 'members.member.purge', effect: 'grant', scope: 'organization', expires_at: '2000-01-01T00:00:00Z' }],
  });
  assert.equal(can(user, effective, 'members.member.purge'), false);
});

test('scopes: own < department < organization', () => {
  const own = buildEffectivePermissions({ roleGrants: [{ key: 'members.profile.update', scope: 'own' }] });
  const dept = buildEffectivePermissions({ roleGrants: [{ key: 'members.profile.update', scope: 'department' }], departmentId: 'd1' });
  const mine = { record: { ownerUserId: 'u1', departmentId: 'd2' } };
  const sameDept = { record: { ownerUserId: 'u9', departmentId: 'd1' } };
  const other = { record: { ownerUserId: 'u9', departmentId: 'd9' } };
  assert.equal(can(user, own, 'members.profile.update', mine), true);
  assert.equal(can(user, own, 'members.profile.update', sameDept), false);
  assert.equal(can(user, dept, 'members.profile.update', sameDept), true);
  assert.equal(can(user, dept, 'members.profile.update', other), false);
  // Without a record the route narrows its query by scope instead.
  assert.equal(scopeFor(user, own, 'members.profile.update'), 'own');
});

test('the widest scope wins when two roles grant the same key', () => {
  const effective = buildEffectivePermissions({ roleGrants: [
    { key: 'members.member.view', scope: 'own' },
    { key: 'members.member.view', scope: 'organization' },
  ] });
  assert.equal(scopeFor(user, effective, 'members.member.view'), 'organization');
});

test('superadmin role allows organization keys but never platform keys', () => {
  const effective = buildEffectivePermissions({ isSuperadmin: true });
  assert.equal(can(user, effective, 'members.member.purge'), true);
  assert.equal(can(user, effective, 'platform.marzpay.payout.create'), false);
});

test('platform keys are refused even when granted', () => {
  const effective = buildEffectivePermissions({ roleGrants: [{ key: 'platform.marzpay.balance.view', scope: 'organization' }] });
  assert.equal(can(user, effective, 'platform.marzpay.balance.view'), false);
});

test('legacy key keeps exactly the access it gave before', () => {
  const effective = buildEffectivePermissions({ roleGrants: [{ key: 'members.view', scope: 'organization' }] });
  assert.equal(decide(user, effective, 'members.member.view').source, 'legacy');
  assert.equal(can(user, effective, 'members.photo.view'), true);
  // members.view never allowed photo changes, editing, documents or trash.
  for (const key of ['members.photo.capture', 'members.photo.upload', 'members.profile.update',
    'members.documents.view', 'members.member.trash', 'members.accounts.open']) {
    assert.equal(can(user, effective, key), false, key);
  }
  const loans = buildEffectivePermissions({ roleGrants: [{ key: 'loans.view', scope: 'organization' }] });
  assert.equal(can(user, loans, 'members.photo.view'), true);
  assert.equal(can(user, loans, 'members.member.view'), false);
});

test('a deny on the new key also blocks its legacy alias', () => {
  const effective = buildEffectivePermissions({
    roleGrants: [{ key: 'members.view', scope: 'organization' }],
    overrides: [{ key: 'members.member.view', effect: 'deny' }],
  });
  assert.equal(can(user, effective, 'members.member.view'), false);
});

test('suspended and pending users are refused', () => {
  const effective = buildEffectivePermissions({ isSuperadmin: true });
  assert.equal(can({ id: 'u1', status: 'suspended' }, effective, 'members.member.view'), false);
  assert.equal(can({ id: 'u1', status: 'pending' }, effective, 'members.member.view'), false);
});

test('serialized form round-trips for the UI', () => {
  const effective = buildEffectivePermissions({
    roleGrants: [{ key: 'members.member.view', scope: 'department' }, { key: 'members.view', scope: 'organization' }],
    overrides: [{ key: 'members.photo.capture', effect: 'grant', scope: 'own' }, { key: 'members.member.trash', effect: 'deny' }],
    departmentId: 'd1',
  });
  const client = deserializeEffective(JSON.parse(JSON.stringify(serializeEffective(effective))));
  for (const key of ['members.member.view', 'members.photo.capture', 'members.member.trash', 'members.photo.view', 'members.profile.update']) {
    assert.equal(can(user, client, key), can(user, effective, key), key);
  }
});

// Keys that replaced hardcoded `role === 'superadmin'` checks (migration 1004).
const FORMERLY_SUPERADMIN_ONLY = [
  'org.diagnostics.view', 'org.diagnostics.manage', 'org.backups.restore.view', 'org.backups.delete',
  'org.comments.moderate', 'org.approvals.override', 'org.docs.manage', 'org.structure.manage',
  'org.presence.view_all', 'org.system_logs.view', 'org.system_logs.delete', 'org.sessions.revoke_any',
  'org.settings.sacco.manage', 'org.roles.assign_privileged', 'org.issues.manage',
  'finance.accounts.mutate', 'finance.ledger.manual_entry', 'finance.savings.force_withdraw',
  'members.group.update', 'members.group.delete',
];

test('former superadmin-only checks: superadmin role keeps them, other roles start without', () => {
  const superadmin = buildEffectivePermissions({ roleGrants: [], isSuperadmin: true });
  const manager = buildEffectivePermissions({
    roleGrants: [{ key: 'finance.manage', scope: 'organization' }, { key: 'roles.manage', scope: 'organization' }],
  });
  for (const key of FORMERLY_SUPERADMIN_ONLY) {
    assert.equal(can(user, superadmin, key), true, key);
    assert.equal(can(user, manager, key), false, key);
  }
});

test('a direct grant (admin-user carry-over) allows exactly that key', () => {
  const admin = buildEffectivePermissions({
    roleGrants: [],
    overrides: [{ key: 'finance.ledger.manual_entry', effect: 'grant', scope: 'organization' }],
  });
  assert.equal(can(user, admin, 'finance.ledger.manual_entry'), true);
  assert.equal(can(user, admin, 'finance.accounts.mutate'), false);
});
