/** POST /api/admin/users/:userId/reset-password — returns a one-time temporary password. */
import { NextResponse } from 'next/server';
import { getUserAuthorityLevel, isOrganizationSuperadmin, requirePermission } from '@/lib/permissions.js';
import { query } from '@/lib/db.js';
import { resetUserPassword } from '@/lib/password-reset.js';
import { withOrganizationRbac } from '@/lib/rbac-tenant.js';
import { passwordResetBlock } from '@/lib/temporary-password.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request, { params }) {
  const permission = await requirePermission(request, 'users.update');
  if (permission instanceof NextResponse) return permission;
  const { auth } = permission;
  const { userId } = await params;
  if (!UUID.test(userId)) return reply({ success: false, error: 'Invalid user' }, 400);
  try {
    return await withOrganizationRbac(auth, async () => {
      const target = (await query('SELECT id, role FROM users WHERE id = $1 AND organization_id = $2', [userId, auth.organizationId])).rows[0];
      if (!target) return reply({ success: false, error: 'User not found' }, 404);

      const [actorIsSuperadmin, targetIsSuperadmin, actorAuthority, targetAuthority] = await Promise.all([
        isOrganizationSuperadmin(auth),
        isOrganizationSuperadmin({ userId: target.id, organizationId: auth.organizationId, role: target.role }),
        getUserAuthorityLevel(auth.userId),
        getUserAuthorityLevel(target.id),
      ]);
      const blocked = passwordResetBlock({ actorId: auth.userId, actorIsSuperadmin, actorAuthority, targetId: target.id, targetIsSuperadmin, targetAuthority });
      if (blocked) return reply({ success: false, error: blocked }, 403);

      const temporaryPassword = await resetUserPassword({ organizationId: auth.organizationId, userId: target.id, actorUserId: auth.userId });
      if (!temporaryPassword) return reply({ success: false, error: 'User not found' }, 404);
      return reply({ success: true, data: { temporaryPassword } });
    });
  } catch (error) {
    console.error('[Reset password] Failed:', error.message);
    return reply({ success: false, error: 'The password could not be reset. Please try again.' }, 500);
  }
}
