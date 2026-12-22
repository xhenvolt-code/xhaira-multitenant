/**
 * GET /api/auth/me
 * Get current user information from session with roles, permissions,
 * hierarchy level, and pending approval count
 */

import { NextResponse } from 'next/server.js';
import { cookies } from 'next/headers.js';
import { getSession, isSessionUnavailable } from '@/lib/session.js';
import { isDatabaseConnectionError } from '@/lib/db.js';
import { logEvent } from '@/lib/xhaira-log.js';
import { logRouteAccess, extractRequestMetadata } from '@/lib/audit.js';
import { query } from '@/lib/db.js';
import { verifyAuth } from '@/lib/auth-utils.js';
import { getUserPermissions, getUserHierarchyLevel, getUserAuthorityLevel, getEffectivePermissions } from '@/lib/permissions.js';
import { serializeEffective } from '@/lib/authz/can.js';
import { enterOrganizationContext, runWithOrganizationContext } from '@/lib/organization-context.js';

export async function GET(request) {
  try {
    const requestMetadata = extractRequestMetadata(request);

    // Get session from cookies
    const cookieStore = await cookies();
    const sessionId = cookieStore.get('xhaira_session')?.value;

    if (!sessionId) {
      await logRouteAccess({
        action: 'ROUTE_DENIED',
        route: '/api/auth/me',
        reason: 'No session provided',
        requestMetadata,
      });

      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // Validate session
    const session = await getSession(sessionId);

    if (!session) {
      await logRouteAccess({
        action: 'ROUTE_DENIED',
        route: '/api/auth/me',
        reason: 'Invalid or expired session',
        requestMetadata,
      });

      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    enterOrganizationContext(session.organizationId);

    // Fetch detailed user information with RBAC roles
    const userResult = await query(
      `SELECT 
        u.id,
        u.email,
        u.name,
        u.role,
        u.role_id,
        u.status,
        u.is_active,
        u.authority_level,
        u.first_login_completed,
        u.created_at,
        u.organization_id,
        o.name AS organization_name,
        o.slug AS organization_slug,
        b.contact_phones AS organization_contact_phones,
        b.contact_email AS organization_contact_email,
        b.website AS organization_website,
        b.address AS organization_address,
        b.use_organization_name_as_app_name,
        b.sidebar_app_name_mode,
        b.logo_url AS organization_logo_url
      FROM users u
      JOIN organizations o ON o.id = u.organization_id
      LEFT JOIN company_branding b
        ON b.organization_id = o.id AND b.is_active = true
      WHERE u.id = $1 AND u.organization_id = $2`,
      [session.userId, session.organizationId]
    );

    if (userResult.rows.length === 0) {
      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      );
    }

    const user = userResult.rows[0];
    let isSuperadmin = user.role === 'superadmin';

    // Fetch RBAC roles for the user
    let rbacRoles = [];
    const rolesResult = await query(
      `SELECT DISTINCT r.name, r.hierarchy_level
         FROM public.users u
         LEFT JOIN public.staff s ON u.staff_id = s.id AND s.organization_id = u.organization_id
         LEFT JOIN public.staff_roles sr ON sr.staff_id = s.id AND sr.organization_id = s.organization_id
         JOIN public.roles r
           ON r.organization_id = u.organization_id AND r.is_active = true
          AND (r.id = COALESCE(sr.role_id, u.role_id) OR (sr.role_id IS NULL AND u.role_id IS NULL AND r.name = u.role))
        WHERE u.id = $1 AND u.organization_id = $2`,
      [user.id, session.organizationId]
    );
    rbacRoles = rolesResult.rows.map(r => r.name);

    // Fetch permissions using cached system
    let permissions = [];
    let permissionAccess = { scopes: {}, denies: [], isSuperadmin, departmentId: null };
    let hierarchyLevel = 5;
    let authorityLevel = user.authority_level ?? 10;
    if (isSuperadmin) {
      permissions = ['*'];
      hierarchyLevel = 1;
      authorityLevel = 100;
    } else {
      let effective;
      [permissions, hierarchyLevel, authorityLevel, effective] = await Promise.all([
        runWithOrganizationContext(session.organizationId, () => getUserPermissions(user.id)),
        runWithOrganizationContext(session.organizationId, () => getUserHierarchyLevel(user.id)),
        runWithOrganizationContext(session.organizationId, () => getUserAuthorityLevel(user.id)),
        runWithOrganizationContext(session.organizationId, () => getEffectivePermissions(user.id)),
      ]);
      // A role flagged is_superadmin (migration 1004) is superadmin too.
      if (effective.isSuperadmin) {
        isSuperadmin = true;
        permissions = ['*'];
      }
      permissionAccess = serializeEffective(effective);
    }

    // Count pending approval requests for this user (if they have authority)
    let pendingApprovals = 0;
    try {
      if (hierarchyLevel <= 3) {
        const approvalResult = await query(
          `SELECT COUNT(*) AS cnt FROM approval_requests WHERE status = 'pending' AND organization_id = $1`,
          [session.organizationId]
        );
        pendingApprovals = parseInt(approvalResult.rows[0]?.cnt || 0, 10);
      }
    } catch (_) { /* approval_requests table may not exist yet */ }

    // Log successful access
    await logRouteAccess({
      action: 'PROTECTED_ROUTE_ACCESS',
      route: '/api/auth/me',
      userId: session.userId,
      requestMetadata,
    });

    return NextResponse.json(
      {
        user: {
          id: user.id,
          organizationId: user.organization_id,
          organization: {
            id: user.organization_id,
            name: user.organization_name,
            slug: user.organization_slug,
            code: user.organization_slug,
            organization_code: user.organization_slug,
            branding: {
              organization_name: user.organization_name,
              organization_code: user.organization_slug,
              contact_phones: user.organization_contact_phones || '',
              contact_email: user.organization_contact_email || '',
              website: user.organization_website || '',
              address: user.organization_address || '',
              use_organization_name_as_app_name: false,
              sidebar_app_name_mode: 'organization_code',
              logo_url: user.organization_logo_url || '',
            },
          },
          email: user.email,
          name: user.name,
          full_name: user.name,
          role: user.role,
          status: user.status,
          is_active: user.is_active,
          is_superadmin: isSuperadmin,
          roles: rbacRoles.length > 0 ? rbacRoles : [user.role],
          permissions: permissions,
          // { scopes: { key: 'own'|'department'|'organization' }, denies, isSuperadmin } for useCan()
          permission_access: permissionAccess,
          hierarchy_level: hierarchyLevel,
          authority_level: authorityLevel,
          first_login_completed: user.first_login_completed ?? true,
          pending_approvals: pendingApprovals,
          created_at: user.created_at,
        },
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  } catch (error) {
    // 503 = "couldn't check, retry"; the client must not treat it as logged out.
    if (isSessionUnavailable(error) || isDatabaseConnectionError(error)) {
      return NextResponse.json(
        { error: 'Service temporarily unavailable. Please retry.', code: 'SESSION_UNAVAILABLE' },
        { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '2' } }
      );
    }
    logEvent('error', 'auth.me_failed', { message: error.message });
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

/** PATCH /api/auth/me  { name } — a signed-in user corrects their own name. */
export async function PATCH(request) {
  try {
    const auth = await verifyAuth(request);
    if (!auth) return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });

    const body = await request.json().catch(() => null);
    const name = typeof body?.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : '';
    if (name.length < 2 || name.length > 255) {
      return NextResponse.json({ success: false, error: 'Enter your name, from 2 to 255 characters.' }, { status: 400 });
    }

    // The old name is kept in the audit log, in the same statement as the change.
    const result = await runWithOrganizationContext(auth.organizationId, () => query(
      `WITH before AS (
         SELECT id, name FROM users WHERE id = $1 AND organization_id = $2 FOR UPDATE
       ), changed AS (
         UPDATE users u SET name = $3::text, updated_at = NOW()
           FROM before WHERE u.id = before.id
         RETURNING u.id, u.name, before.name AS old_name
       ), logged AS (
         INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, organization_id)
         SELECT id, 'PROFILE_NAME_CHANGED', 'user', id, jsonb_build_object('from', old_name, 'to', name), $2
           FROM changed WHERE old_name IS DISTINCT FROM name
       )
       SELECT name FROM changed`,
      [auth.userId, auth.organizationId, name]
    ));
    if (!result.rows[0]) return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 });
    return NextResponse.json({ success: true, data: result.rows[0] }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (isSessionUnavailable(error) || isDatabaseConnectionError(error)) {
      return NextResponse.json(
        { success: false, error: 'Service temporarily unavailable. Please retry.', code: 'SESSION_UNAVAILABLE' },
        { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '2' } }
      );
    }
    logEvent('error', 'auth.profile_update_failed', { message: error.message });
    return NextResponse.json({ success: false, error: 'Your profile could not be saved. Please try again.' }, { status: 500 });
  }
}
