#!/usr/bin/env node
/**
 * Xhaira member-access report: for every organization role, which member
 * actions it could do BEFORE the granular permissions (the old checks) and
 * AFTER (the new keys, via src/lib/authz/can.js). Read-only.
 *
 * Usage: node scripts/xhaira-access-report.mjs [--json]
 * Connection: DATABASE_URL from the environment or .env.local.
 *
 * Expected after migration 1004: no role gains or loses anything. A role only
 * gains access later, when the organization superadmin grants a key in the UI.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config as loadEnv } from 'dotenv';
import { buildEffectivePermissions, can } from '../src/lib/authz/can.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv({ path: path.join(root, '.env.local') });

// action -> how it was checked before, and the key that checks it now.
// `before` lists keys any one of which allowed it; [] means superadmin only
// (the old check named a key that did not exist in the catalog).
export const MEMBER_ACTIONS = [
  { action: 'List / search members',          before: ['members.view'],                              after: ['members.member.view'] },
  { action: 'Register member',                before: ['members.create'],                            after: ['members.member.create'] },
  { action: 'View member profile',            before: ['members.view'],                              after: ['members.member.view'] },
  { action: 'Edit member profile',            before: ['members.manage'],                            after: ['members.profile.update'] },
  { action: 'View member photo',              before: ['members.view', 'loans.view', 'accounts.view'], after: ['members.photo.view'] },
  { action: 'Take member photo (camera)',     before: ['members.manage', 'accounts.manage'],         after: ['members.photo.capture'], loanRule: true },
  { action: 'Upload member photo (file)',     before: ['members.manage', 'accounts.manage'],         after: ['members.photo.upload'], loanRule: true },
  { action: 'Delete member photo',            before: ['members.manage', 'accounts.manage'],         after: ['members.photo.delete'], loanRule: true },
  { action: 'View member accounts',           before: ['members.view'],                              after: ['members.accounts.view'] },
  { action: 'Open member account',            before: ['members.manage'],                            after: ['members.accounts.open'] },
  { action: 'View account statement',         before: ['members.view'],                              after: ['members.accounts.statement.view'] },
  { action: 'View member audit trail',        before: ['members.view'],                              after: ['members.audit.view'] },
  { action: 'List member documents',          before: ['members.manage'],                            after: ['members.documents.view'] },
  { action: 'Upload member document',         before: ['members.manage'],                            after: ['members.documents.upload'] },
  { action: 'Download member document',       before: ['members.manage'],                            after: ['members.documents.download'] },
  { action: 'Move member to trash',           before: ['members.manage'],                            after: ['members.member.trash'] },
  { action: 'View trash',                     before: ['members.manage'],                            after: ['members.trash.view'] },
  { action: 'Restore from trash',             before: ['members.manage'],                            after: ['members.member.restore'] },
  { action: 'Delete permanently',             before: ['members.manage'],                            after: ['members.member.purge'] },
  { action: 'View member field settings',     before: ['members.view'],                              after: ['members.settings.fields.view'] },
  { action: 'Change member field settings',   before: [],                                            after: ['members.settings.fields.manage'] },
  { action: 'View member document settings',  before: ['members.view'],                              after: ['members.settings.documents.view'] },
  { action: 'Change member document settings', before: [],                                           after: ['members.settings.documents.manage'] },
];

export function accessFor(roleKeys, { isSuperadmin = false } = {}) {
  const held = new Set(roleKeys);
  const effective = buildEffectivePermissions({
    roleGrants: roleKeys.map((key) => ({ key, scope: 'organization' })),
    isSuperadmin,
  });
  const user = { id: 'report', status: 'active' };
  return MEMBER_ACTIONS.map((item) => {
    const before = isSuperadmin || item.before.some((key) => held.has(key)) ||
      (item.loanRule && held.has('loans.manage') ? 'members with a loan' : false);
    const after = item.after.some((key) => can(user, effective, key)) ||
      (item.loanRule && held.has('loans.manage') ? 'members with a loan' : false);
    return { action: item.action, before, after, changed: before !== after };
  });
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const client = new pg.Client({ connectionString: url, ssl: /neon\.tech|sslmode=/.test(url) ? { rejectUnauthorized: false } : undefined });
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const hasFlag = (await client.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'roles' AND column_name = 'is_superadmin'"
    )).rowCount > 0;
    const roles = await client.query(
      `SELECT o.name AS organization, r.id, r.name, ${hasFlag ? 'r.is_superadmin' : "LOWER(r.name) = 'superadmin'"} AS is_superadmin,
              COALESCE(ARRAY_AGG(p.module || '.' || p.action) FILTER (WHERE p.id IS NOT NULL), '{}') AS keys
         FROM public.roles r
         JOIN public.organizations o ON o.id = r.organization_id
         LEFT JOIN public.role_permissions rp ON rp.role_id = r.id AND rp.organization_id = r.organization_id
         LEFT JOIN public.permissions p ON p.id = rp.permission_id
        WHERE r.is_active = true
        GROUP BY o.id, o.name, r.id
        ORDER BY o.name, r.name`
    );
    await client.query('ROLLBACK');
    const report = roles.rows.map((role) => ({
      organization: role.organization,
      role: role.name,
      access: accessFor(role.keys, { isSuperadmin: role.is_superadmin }),
    }));
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      let changes = 0;
      for (const entry of report) {
        const changed = entry.access.filter((row) => row.changed);
        changes += changed.length;
        const allowed = entry.access.filter((row) => row.after).map((row) => row.action);
        console.log(`\n${entry.organization} / ${entry.role}: ${allowed.length}/${MEMBER_ACTIONS.length} member actions`);
        for (const row of changed) console.log(`  CHANGED  ${row.action}: before=${row.before} after=${row.after}`);
      }
      console.log(`\n${changes === 0 ? 'No access changes.' : `${changes} access change(s) — review before deploying.`}`);
      process.exitCode = changes === 0 ? 0 : 1;
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
