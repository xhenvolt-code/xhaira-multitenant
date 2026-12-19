/**
 * Organization-scoped staff role assignments.
 */
import { isOrganizationSuperadmin } from '@/lib/permissions.js';
import { canUser } from '@/lib/permissions.js';
import { NextResponse } from 'next/server';
import { getPool, query } from '@/lib/db.js';
import { invalidateAllPermissionCaches, requirePermission } from '@/lib/permissions.js';
import { logRbacEvent, extractRbacMetadata } from '@/lib/rbac-audit.js';
import { dispatch } from '@/lib/system-events.js';
import { withOrganizationRbac } from '@/lib/rbac-tenant.js';
import { applyDiff, parseGrantDiff } from '@/lib/authz/grant-diff.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request, { params }) {
  const permission = await requirePermission(request, 'staff.update');
  if (permission instanceof NextResponse) return permission;
  const { auth } = permission;
  const { staffId } = await params;

  try {
    const result = await withOrganizationRbac(auth, () => query(
      `SELECT r.id, r.name, r.description, r.hierarchy_level, r.authority_level,
              r.is_system, r.department_id,
              COALESCE(d.name, d.department_name) AS department_name,
              sr.assigned_by, sr.assigned_at
         FROM public.staff_roles sr
         JOIN public.staff s ON s.id = sr.staff_id AND s.organization_id = sr.organization_id
         JOIN public.roles r ON r.id = sr.role_id AND r.organization_id = sr.organization_id
         LEFT JOIN public.departments d ON d.id = r.department_id AND d.organization_id = r.organization_id
        WHERE sr.staff_id = $1 AND sr.organization_id = $2
        ORDER BY r.authority_level DESC`,
      [staffId, auth.organizationId]
    ));
    return NextResponse.json({ success: true, data: result.rows });
  } catch (error) {
    console.error('Failed to fetch staff roles:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch staff roles' }, { status: 500 });
  }
}

export async function POST(request, { params }) {
  const permission = await requirePermission(request, 'staff.update');
  if (permission instanceof NextResponse) return permission;
  const { auth } = permission;
  const { staffId } = await params;

  let body;
  try { body = await request.json(); } catch {
    return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400 });
  }
  // Preferred: { add: [roleId], remove: [roleId] } — applied to the roles the
  // staff member has at that moment, so nothing else changes. Legacy:
  // { role_ids: [...] } — the full list (kept for older app builds).
  let roleDiff;
  try {
    roleDiff = parseGrantDiff(body);
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 400 });
  }
  const roleIds = roleDiff ? [] : (body.role_ids ?? body.roleIds ?? []);
  if (!Array.isArray(roleIds) || roleIds.some((id) => typeof id !== 'string' || !UUID_PATTERN.test(id))) {
    return NextResponse.json({ success: false, error: 'role_ids must be an array of role UUIDs' }, { status: 400 });
  }
  let uniqueRoleIds = [...new Set(roleIds.map((id) => id.toLowerCase()))];
  const client = await withOrganizationRbac(auth, () => getPool().connect());

  try {
    await client.query('BEGIN');
    const staffResult = await client.query(
      'SELECT id, role_id, linked_user_id, user_id FROM public.staff WHERE id = $1 AND organization_id = $2 FOR UPDATE',
      [staffId, auth.organizationId]
    );
    if (!staffResult.rows[0]) {
      await client.query('ROLLBACK');
      return NextResponse.json({ success: false, error: 'Staff member not found' }, { status: 404 });
    }

    const previous = await client.query(
      'SELECT role_id FROM public.staff_roles WHERE staff_id = $1 AND organization_id = $2',
      [staffId, auth.organizationId]
    );
    const previousIds = previous.rows.map((row) => String(row.role_id).toLowerCase());
    if (roleDiff) uniqueRoleIds = applyDiff(previousIds, roleDiff);
    const added = uniqueRoleIds.filter((id) => !previousIds.includes(id));
    const removed = previousIds.filter((id) => !uniqueRoleIds.includes(id));
    // Only roles being added or removed are checked against the editor's
    // authority in diff mode; roles the staff member keeps are not re-judged.
    const checkedIds = new Set(roleDiff ? [...added, ...removed] : uniqueRoleIds);

    const targetRoles = uniqueRoleIds.length
      ? await client.query(
        'SELECT id, name, authority_level, is_active FROM public.roles WHERE id = ANY($1::uuid[]) AND organization_id = $2',
        [uniqueRoleIds, auth.organizationId]
      )
      : { rows: [] };
    // New assignments must be active roles of this organization (kept roles are left as they are).
    const mustBeActive = roleDiff ? added : uniqueRoleIds;
    const activeIds = new Set(targetRoles.rows.filter((role) => role.is_active).map((role) => String(role.id).toLowerCase()));
    if (mustBeActive.some((id) => !activeIds.has(id))) {
      await client.query('ROLLBACK');
      return NextResponse.json({ success: false, error: 'One or more selected roles are unavailable in this organization' }, { status: 400 });
    }
    if (targetRoles.rows.some((role) => role.name === 'superadmin' && checkedIds.has(String(role.id).toLowerCase()))) {
      await client.query('ROLLBACK');
      return NextResponse.json({ success: false, error: 'The superadmin role cannot be assigned to staff' }, { status: 403 });
    }
    if (targetRoles.rows.some((role) => role.name === 'admin' && checkedIds.has(String(role.id).toLowerCase())) &&
        !(await canUser(auth, 'org.roles.assign_privileged'))) {
      await client.query('ROLLBACK');
      return NextResponse.json({ success: false, error: 'Only the organization superadmin can assign the admin role' }, { status: 403 });
    }
    // Removed roles: same authority rule as adding them.
    const removedRoles = removed.length
      ? (await client.query(
        'SELECT id, name, authority_level FROM public.roles WHERE id = ANY($1::uuid[]) AND organization_id = $2',
        [removed, auth.organizationId]
      )).rows
      : [];
    const judgedRoles = [...targetRoles.rows.filter((role) => checkedIds.has(String(role.id).toLowerCase())), ...(roleDiff ? removedRoles : [])];

    if (judgedRoles.length > 0 && !(await isOrganizationSuperadmin(auth))) {
      const authority = await client.query(
        `SELECT COALESCE(MAX(r.authority_level), 0) AS max_authority
           FROM public.users u
           JOIN public.staff s ON s.id = u.staff_id AND s.organization_id = u.organization_id
           JOIN public.staff_roles sr ON sr.staff_id = s.id AND sr.organization_id = s.organization_id
           JOIN public.roles r ON r.id = sr.role_id AND r.organization_id = sr.organization_id
          WHERE u.id = $1 AND u.organization_id = $2`,
        [auth.userId, auth.organizationId]
      );
      const assignerAuthority = Number(authority.rows[0]?.max_authority || 0);
      if (judgedRoles.some((role) => Number(role.authority_level || 0) >= assignerAuthority)) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'You cannot assign or remove a role at or above your authority level' }, { status: 403 });
      }
    }

    // Touch only what changed: kept roles keep their assigned_by / assigned_at.
    if (removed.length > 0) {
      await client.query(
        'DELETE FROM public.staff_roles WHERE staff_id = $1 AND organization_id = $2 AND role_id = ANY($3::uuid[])',
        [staffId, auth.organizationId, removed]
      );
    }
    for (const roleId of added) {
      await client.query(
        `INSERT INTO public.staff_roles (staff_id, role_id, assigned_by, organization_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (staff_id, role_id) DO NOTHING`,
        [staffId, roleId, auth.userId, auth.organizationId]
      );
    }

    // Keep the current primary role if the staff member still has it.
    const currentPrimary = String(staffResult.rows[0].role_id || '').toLowerCase();
    const primaryId = roleDiff && uniqueRoleIds.includes(currentPrimary) ? currentPrimary : uniqueRoleIds[0];
    const primaryRole = targetRoles.rows.find((role) => String(role.id).toLowerCase() === primaryId);
    await client.query(
      'UPDATE public.staff SET role_id = $1, updated_at = NOW() WHERE id = $2 AND organization_id = $3',
      [primaryRole?.id || null, staffId, auth.organizationId]
    );
    const linkedUserId = staffResult.rows[0].linked_user_id || staffResult.rows[0].user_id;
    if (linkedUserId) {
      await client.query(
        `UPDATE public.users
            SET role_id = $1, role = $2, authority_level = $3, updated_at = NOW()
          WHERE id = $4 AND organization_id = $5`,
        [primaryRole?.id || null, 'user', primaryRole?.authority_level || 10, linkedUserId, auth.organizationId]
      );
    }
    await client.query('COMMIT');

    await withOrganizationRbac(auth, () => logRbacEvent({
      userId: auth.userId,
      action: 'staff_roles_changed',
      entityType: 'staff',
      entityId: staffId,
      details: { previousRoleIds: previousIds, newRoleIds: uniqueRoleIds, added, removed },
      ...extractRbacMetadata(request),
    }));
    invalidateAllPermissionCaches();
    dispatch('role_assigned', {
      entityType: 'staff', entityId: staffId,
      description: `Role assignments updated for staff member (${uniqueRoleIds.length} role(s))`,
      metadata: { roleIds: uniqueRoleIds, assignedBy: auth.userId },
      actorId: auth.userId,
    });
    return NextResponse.json({ success: true, message: `${uniqueRoleIds.length} role(s) assigned`, assigned: uniqueRoleIds.length, role_ids: uniqueRoleIds, added, removed });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) {
      console.error('Failed to roll back staff role update:', rollbackError);
    }
    console.error('Failed to assign staff roles:', error);
    return NextResponse.json({ success: false, error: 'Failed to assign staff roles' }, { status: 500 });
  } finally {
    client.release();
  }
}

export async function DELETE(request, { params }) {
  const permission = await requirePermission(request, 'staff.update');
  if (permission instanceof NextResponse) return permission;
  const { auth } = permission;
  const { staffId } = await params;
  let body;
  try { body = await request.json(); } catch {
    return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400 });
  }
  if (typeof body.role_id !== 'string' || !UUID_PATTERN.test(body.role_id)) {
    return NextResponse.json({ success: false, error: 'role_id must be a role UUID' }, { status: 400 });
  }

  const client = await withOrganizationRbac(auth, () => getPool().connect());
  try {
    await client.query('BEGIN');
    const deleted = await client.query(
        `DELETE FROM public.staff_roles
          WHERE staff_id = $1 AND role_id = $2 AND organization_id = $3
          RETURNING staff_id`,
        [staffId, body.role_id, auth.organizationId]
    );
    if (!deleted.rows[0]) {
      await client.query('ROLLBACK');
      return NextResponse.json({ success: false, error: 'Role assignment not found' }, { status: 404 });
    }
    const remaining = await client.query(
        `SELECT r.id, r.name, r.authority_level
           FROM public.staff_roles sr
           JOIN public.roles r ON r.id = sr.role_id AND r.organization_id = sr.organization_id
          WHERE sr.staff_id = $1 AND sr.organization_id = $2
          ORDER BY sr.assigned_at LIMIT 1`,
        [staffId, auth.organizationId]
    );
    await client.query(
        'UPDATE public.staff SET role_id = $1, updated_at = NOW() WHERE id = $2 AND organization_id = $3',
        [remaining.rows[0]?.id || null, staffId, auth.organizationId]
    );
    const user = await client.query(
        'SELECT COALESCE(linked_user_id, user_id) AS user_id FROM public.staff WHERE id = $1 AND organization_id = $2',
        [staffId, auth.organizationId]
    );
    if (user.rows[0]?.user_id) {
      await client.query(
          `UPDATE public.users SET role_id = $1, role = $2, authority_level = $3, updated_at = NOW()
            WHERE id = $4 AND organization_id = $5`,
          [remaining.rows[0]?.id || null, 'user', remaining.rows[0]?.authority_level || 10, user.rows[0].user_id, auth.organizationId]
      );
    }
    await client.query('COMMIT');
    invalidateAllPermissionCaches();
    await withOrganizationRbac(auth, () => logRbacEvent({
      userId: auth.userId,
      action: 'staff_role_removed',
      entityType: 'staff',
      entityId: staffId,
      details: { roleId: body.role_id },
      ...extractRbacMetadata(request),
    }));
    dispatch('role_removed', {
      entityType: 'staff', entityId: staffId,
      description: 'Role removed from staff member',
      metadata: { roleId: body.role_id, removedBy: auth.userId },
      actorId: auth.userId,
    });
    return NextResponse.json({ success: true, message: 'Role removed from staff' });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) {
      console.error('Failed to roll back staff role removal:', rollbackError);
    }
    console.error('Failed to remove staff role:', error);
    return NextResponse.json({ success: false, error: 'Failed to remove staff role' }, { status: 500 });
  } finally {
    client.release();
  }
}
