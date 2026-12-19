import { runWithOrganizationContext } from '@/lib/organization-context.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function withOrganizationRbac(auth, callback) {
  if (!auth?.organizationId || !UUID_PATTERN.test(auth.organizationId)) {
    throw new TypeError('An authenticated organization is required for RBAC access');
  }
  return runWithOrganizationContext(auth.organizationId, callback);
}

export function normalizePermissionIds(permissionIds) {
  if (!Array.isArray(permissionIds) || permissionIds.some((id) => typeof id !== 'string' || !UUID_PATTERN.test(id))) {
    throw new TypeError('permission_ids must be an array of permission UUIDs');
  }
  return [...new Set(permissionIds)];
}

export async function replaceRolePermissions(client, roleId, organizationId, permissionIds) {
  const ids = normalizePermissionIds(permissionIds);
  if (ids.length > 0) {
    const available = await client.query(
      'SELECT id FROM public.permissions WHERE id = ANY($1::uuid[])',
      [ids]
    );
    if (available.rows.length !== ids.length) {
      throw new TypeError('One or more selected permissions do not exist');
    }
  }

  await client.query(
    'DELETE FROM public.role_permissions WHERE role_id = $1 AND organization_id = $2',
    [roleId, organizationId]
  );
  if (ids.length > 0) {
    await client.query(
      `INSERT INTO public.role_permissions (role_id, permission_id, organization_id)
       SELECT $1, p.id, $2
         FROM public.permissions p
        WHERE p.id = ANY($3::uuid[])
       ON CONFLICT (role_id, permission_id) DO NOTHING`,
      [roleId, organizationId, ids]
    );
  }
  return ids.length;
}

// ── Additive changes (Phase 3) ──────────────────────────────────────────────
// Role permission changes are diffs applied to what is stored now, never a
// whole-list replacement, so a stale screen or a concurrent editor cannot
// silently remove grants. See src/lib/authz/grant-diff.js.

export class RbacConflictError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'RbacConflictError';
    this.details = details;
  }
}

export async function readRolePermissionIds(client, roleId, organizationId) {
  const result = await client.query(
    'SELECT permission_id FROM public.role_permissions WHERE role_id = $1 AND organization_id = $2',
    [roleId, organizationId]
  );
  return result.rows.map((row) => String(row.permission_id).toLowerCase());
}

async function readRoleVersion(client, roleId, organizationId) {
  const result = await client.query(
    "SELECT COALESCE((to_jsonb(r)->>'version')::int, 1) AS version FROM public.roles r WHERE r.id = $1 AND r.organization_id = $2",
    [roleId, organizationId]
  );
  return Number(result.rows[0]?.version || 1);
}

/**
 * Apply { grant, revoke } to a role inside the caller's transaction (the
 * caller has locked the role row with SELECT ... FOR UPDATE).
 * Returns { applied, version, permissionIds, staleVersion }.
 *   applied:      what actually changed (no-ops removed)
 *   staleVersion: the caller's expectedVersion was older than the stored
 *                 one, i.e. someone else changed the role meanwhile. Their
 *                 changes are kept; the caller's diff is applied on top.
 */
export async function applyRolePermissionDiff(client, { roleId, organizationId, diff, expectedVersion }) {
  const touched = [...diff.grant, ...diff.revoke];
  if (diff.grant.length > 0) {
    const found = await client.query(
      'SELECT id, module FROM public.permissions WHERE id = ANY($1::uuid[])',
      [diff.grant]
    );
    if (found.rows.length !== diff.grant.length) {
      throw new TypeError('One or more selected permissions do not exist');
    }
    if (found.rows.some((row) => String(row.module).toLowerCase() === 'platform')) {
      throw new TypeError('Platform permissions cannot be granted inside an organization');
    }
  }
  const current = await readRolePermissionIds(client, roleId, organizationId);
  const before = await readRoleVersion(client, roleId, organizationId);
  const stored = new Set(current);
  const applied = {
    grant: diff.grant.filter((id) => !stored.has(id)),
    revoke: diff.revoke.filter((id) => stored.has(id)),
  };
  if (applied.grant.length > 0) {
    await client.query(
      `INSERT INTO public.role_permissions (role_id, permission_id, organization_id)
       SELECT $1, ids.id, $2 FROM unnest($3::uuid[]) AS ids(id)
       ON CONFLICT (role_id, permission_id) DO NOTHING`,
      [roleId, organizationId, applied.grant]
    );
  }
  if (applied.revoke.length > 0) {
    await client.query(
      `DELETE FROM public.role_permissions
        WHERE role_id = $1 AND organization_id = $2 AND permission_id = ANY($3::uuid[])`,
      [roleId, organizationId, applied.revoke]
    );
  }
  let version = before;
  if (applied.grant.length + applied.revoke.length > 0) {
    const bumped = await client.query(
      `UPDATE public.roles SET version = version + 1, updated_at = NOW()
        WHERE id = $1 AND organization_id = $2 RETURNING version`,
      [roleId, organizationId]
    );
    version = Number(bumped.rows[0]?.version || before + 1);
  }
  const permissionIds = current.filter((id) => !applied.revoke.includes(id)).concat(applied.grant);
  return {
    applied,
    version,
    permissionIds,
    touched,
    staleVersion: expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== before,
  };
}

/**
 * Whole-list save from an older screen: allowed only when the screen saw the
 * version that is stored now, so the list really is "what I saw + my edits".
 * Otherwise RbacConflictError (HTTP 409) with the stored list.
 */
export async function replaceRolePermissionsChecked(client, { roleId, organizationId, permissionIds, expectedVersion }) {
  const before = await readRoleVersion(client, roleId, organizationId);
  if (expectedVersion === undefined || expectedVersion === null || Number(expectedVersion) !== before) {
    throw new RbacConflictError(
      'This role was changed since you opened it (or your screen is out of date). Reload it and apply your change again.',
      { version: before, permissionIds: await readRolePermissionIds(client, roleId, organizationId) }
    );
  }
  const current = await readRolePermissionIds(client, roleId, organizationId);
  const wanted = normalizePermissionIds(permissionIds).map((id) => id.toLowerCase());
  return applyRolePermissionDiff(client, {
    roleId, organizationId, expectedVersion,
    diff: { grant: wanted.filter((id) => !current.includes(id)), revoke: current.filter((id) => !wanted.includes(id)) },
  });
}
