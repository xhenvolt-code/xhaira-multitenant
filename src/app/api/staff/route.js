import { NextResponse } from 'next/server';
import { canUser } from '@/lib/permissions.js';
import { query, getPool } from '@/lib/db.js';
import { verifyAuth } from '@/lib/auth-utils.js';
import { assertAuthorityOver, invalidatePermissionCache, requirePermission } from '@/lib/permissions.js';
import { dispatch } from '@/lib/system-events.js';
import { hashPassword } from '@/lib/auth.js';
import { logError } from '@/lib/system-logs.js';
import { withOrganizationRbac } from '@/lib/rbac-tenant.js';
import { ensureEmployeeWallet } from '@/lib/employee-account-service.js';

// GET /api/staff — staff.view
export async function GET(request) {
  const perm = await requirePermission(request, 'staff.view');
  if (perm instanceof NextResponse) return perm;
  try {
    const { searchParams } = new URL(request.url);
    const department = searchParams.get('department');
    const status = searchParams.get('status');

    let sql = `SELECT s.*, m.name as manager_name, a.name as salary_account_name,
                      r.name as role_name, r.hierarchy_level, r.alias as role_alias,
                      d.name as dept_name,
                      CASE
                        WHEN up.last_ping > NOW() - INTERVAL '60 seconds' THEN 'online'
                        WHEN up.last_ping > NOW() - INTERVAL '5 minutes' THEN 'away'
                        ELSE 'offline'
                      END AS presence_status,
                      up.last_ping AS last_seen_at,
                      u.role AS user_role, u.is_superadmin AS user_is_superadmin,
                      (SELECT COALESCE(json_agg(json_build_object(
                        'id', sr_r.id, 'name', sr_r.name,
                        'authority_level', sr_r.authority_level,
                        'department_name', COALESCE(sr_d.name, sr_d.department_name)
                      )), '[]'::json)
                       FROM staff_roles sr2
                       JOIN roles sr_r ON sr2.role_id = sr_r.id AND sr_r.organization_id = sr2.organization_id
                       LEFT JOIN departments sr_d
                         ON sr_r.department_id = sr_d.id AND sr_d.organization_id = sr_r.organization_id
                       WHERE sr2.staff_id = s.id
                         AND sr2.organization_id = s.organization_id) AS assigned_roles
               FROM staff s
               LEFT JOIN staff m ON s.manager_id = m.id AND m.organization_id = s.organization_id
               LEFT JOIN accounts a ON s.salary_account_id = a.id AND a.organization_id = s.organization_id
               LEFT JOIN roles r ON s.role_id = r.id AND r.organization_id = s.organization_id
               LEFT JOIN departments d ON s.department_id = d.id AND d.organization_id = s.organization_id
               LEFT JOIN users u
                 ON u.organization_id = s.organization_id
                AND (
                  u.id = COALESCE(s.linked_user_id, s.user_id)
                  OR (s.linked_user_id IS NULL AND s.user_id IS NULL AND s.email IS NOT NULL AND LOWER(s.email) = LOWER(u.email))
                )
               LEFT JOIN user_presence up ON u.id = up.user_id AND up.organization_id = u.organization_id
               WHERE s.organization_id = $1
                 AND (COALESCE(s.linked_user_id, s.user_id) IS NULL OR u.id IS NOT NULL)`;
    const params = [perm.auth.organizationId];
    if (department) { params.push(department); sql += ` AND (s.department = $${params.length} OR d.name = $${params.length})`; }
    if (status) { params.push(status); sql += ` AND s.status = $${params.length}`; }
    sql += ` ORDER BY s.joined_at DESC NULLS LAST, s.created_at DESC`;
    const result = await withOrganizationRbac(perm.auth, () => query(sql, params));
    const superadmins = await withOrganizationRbac(perm.auth, () => query(
      `SELECT u.id, u.name, u.email, u.status, u.is_active, u.created_at,
              CASE
                WHEN up.last_ping > NOW() - INTERVAL '60 seconds' THEN 'online'
                WHEN up.last_ping > NOW() - INTERVAL '5 minutes' THEN 'away'
                ELSE 'offline'
              END AS presence_status,
              up.last_ping AS last_seen_at
         FROM public.users u
         LEFT JOIN public.user_presence up
           ON up.user_id = u.id AND up.organization_id = u.organization_id
        WHERE u.organization_id = $1
          AND (LOWER(u.role) = 'superadmin' OR u.is_superadmin IS TRUE)
          AND NOT EXISTS (
            SELECT 1 FROM public.staff s
             WHERE s.organization_id = u.organization_id
               AND (COALESCE(s.linked_user_id, s.user_id) = u.id
                    OR (s.linked_user_id IS NULL AND s.user_id IS NULL
                        AND s.email IS NOT NULL AND LOWER(s.email) = LOWER(u.email)))
          )`,
      [perm.auth.organizationId]
    ));
    const directorRows = superadmins.rows.map(user => ({
      id: user.id,
      name: user.name,
      email: user.email,
      role: 'CEO',
      role_name: 'CEO',
      position: 'Chief Executive Officer',
      status: user.status || (user.is_active ? 'active' : 'inactive'),
      account_status: user.is_active ? 'active' : 'suspended',
      user_id: user.id,
      linked_user_id: user.id,
      manager_id: null,
      department: null,
      dept_name: null,
      hierarchy_level: 1,
      presence_status: user.presence_status,
      last_seen_at: user.last_seen_at,
      assigned_roles: [{ id: `organization-director-role-${user.id}`, name: 'Top-level director (CEO)' }],
      is_organization_director: true,
      created_at: user.created_at,
    }));
    const staffRows = result.rows.map(row => {
      if (String(row.user_role || row.role || '').toLowerCase() !== 'superadmin' && row.user_is_superadmin !== true) return row;
      return {
        ...row,
        role: 'CEO',
        role_name: 'CEO',
        position: row.position || 'Chief Executive Officer',
        hierarchy_level: 1,
        is_organization_director: true,
        assigned_roles: [{ id: `organization-director-role-${row.id}`, name: 'Top-level director (CEO)' }],
      };
    });
    const rows = [...directorRows, ...staffRows];
    return NextResponse.json({ success: true, data: rows });
  } catch (error) {
    console.error('[Staff] GET error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch staff' }, { status: 500 });
  }
}

// POST /api/staff — creates staff and salary wallet atomically; login creation is optional.
export async function POST(request) {
  const perm = await requirePermission(request, 'staff.create');
  if (perm instanceof NextResponse) return perm;
  const auth = perm.auth;

  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400 }); }

  const {
    name, email, phone, department, department_id,
    role_id, status = 'active', joined_at, notes, position,
    salary, salary_currency = 'UGX', salary_account_id,
    manager_id, hire_date, photo_url,
    username, password, create_account = true,
    // Legacy nested wrapper still accepted
    account,
  } = body;

  const shouldCreateAccount = create_account !== false;
  const resolvedUsername = (username || account?.username || '').trim();
  const resolvedPassword = password || account?.password || '';

  // ── Validation ─────────────────────────────────────────────────────────────
  const errors = [];
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!name?.trim())                           errors.push('Full name is required');
  if (shouldCreateAccount && !email?.trim()) errors.push('Email is required to create a login account');
  if (shouldCreateAccount && !resolvedUsername) errors.push('Username is required to create a login account');
  else if (shouldCreateAccount && resolvedUsername.length < 3) errors.push('Username must be at least 3 characters');
  if (shouldCreateAccount && !resolvedPassword) errors.push('Temporary password is required to create a login account');
  else if (shouldCreateAccount && resolvedPassword.length < 8) errors.push('Password must be at least 8 characters');
  if (!role_id)                                errors.push('Role is required');
  if (!department_id)                          errors.push('Department is required');
  if (role_id && !uuidPattern.test(role_id)) errors.push('Role ID must be a valid UUID');
  if (department_id && !uuidPattern.test(department_id)) errors.push('Department ID must be a valid UUID');
  if (salary_account_id && !uuidPattern.test(salary_account_id)) errors.push('Salary account ID must be a valid UUID');
  if (manager_id && !uuidPattern.test(manager_id)) errors.push('Manager ID must be a valid UUID');

  if (errors.length > 0) {
    return NextResponse.json({ success: false, error: errors.join('; ') }, { status: 400 });
  }

  const cleanEmail    = (email || '').trim().toLowerCase();
  const cleanUsername = resolvedUsername.toLowerCase();

  // ── Pre-flight DB checks (before opening transaction) ─────────────────────
  const [emailCheck, usernameCheck, roleCheck, deptCheck] = await withOrganizationRbac(auth, () => Promise.all([
    shouldCreateAccount ? query('SELECT id FROM users WHERE LOWER(email) = $1 AND organization_id = $2', [cleanEmail, auth.organizationId]) : Promise.resolve({ rows: [] }),
    shouldCreateAccount ? query('SELECT id FROM users WHERE LOWER(username) = $1 AND organization_id = $2', [cleanUsername, auth.organizationId]) : Promise.resolve({ rows: [] }),
    query('SELECT id, name, authority_level FROM roles WHERE id = $1 AND organization_id = $2 AND is_active = true', [role_id, auth.organizationId]),
    query('SELECT id, name FROM departments WHERE id = $1 AND organization_id = $2', [department_id, auth.organizationId]),
  ]));

  if (emailCheck.rows.length > 0)
    return NextResponse.json({ success: false, error: 'A user account with this email already exists.' }, { status: 409 });
  if (usernameCheck.rows.length > 0)
    return NextResponse.json({ success: false, error: 'Username is already taken.' }, { status: 409 });
  if (roleCheck.rows.length === 0)
    return NextResponse.json({ success: false, error: 'Selected role not found.' }, { status: 400 });
  if (deptCheck.rows.length === 0)
    return NextResponse.json({ success: false, error: 'Selected department not found.' }, { status: 400 });
  if (manager_id) {
    const managerResult = await withOrganizationRbac(auth, () => query(
      `SELECT EXISTS (SELECT 1 FROM public.staff WHERE id = $1 AND organization_id = $2)
              OR EXISTS (SELECT 1 FROM public.users WHERE id = $1 AND organization_id = $2
                          AND (LOWER(role) = 'superadmin' OR is_superadmin IS TRUE)) AS valid_manager`,
      [manager_id, auth.organizationId]
    ));
    if (!managerResult.rows[0]?.valid_manager) {
      return NextResponse.json({ success: false, error: 'Selected manager was not found in this organization.' }, { status: 400 });
    }
  }

  const role = roleCheck.rows[0];
  const dept = deptCheck.rows[0];

  const authorityBlock = await assertAuthorityOver(auth, role.authority_level ?? 0);
  if (authorityBlock) return authorityBlock;
  if (['admin', 'superadmin'].includes(role.name) && !(await canUser(auth, 'org.roles.assign_privileged'))) {
    return NextResponse.json({ success: false, error: 'Only the organization superadmin can create administrators.' }, { status: 403 });
  }
  if (role.name === 'superadmin') {
    return NextResponse.json({ success: false, error: 'A new organization superadmin can only be created through organization registration.' }, { status: 403 });
  }

  // Hash password before the transaction (CPU work)
  const passwordHash = shouldCreateAccount ? await hashPassword(resolvedPassword) : null;

  // ── Atomic transaction ─────────────────────────────────────────────────────
  const client = await withOrganizationRbac(auth, () => getPool().connect());
  let newUser  = null;
  let newStaff = null;
  let employeeWallet = null;
  let transactionStep = 'begin';

  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.organization_id', $1, true)", [auth.organizationId]);

    if (shouldCreateAccount) {
      transactionStep = 'create user';
      const userResult = await client.query(
        `INSERT INTO users
           (email, username, name, password_hash, role, role_id, organization_id,
            status, is_active, must_reset_password, first_login_completed, authority_level)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'active',true,true,false,$8)
         RETURNING id, email, username, name, role, authority_level`,
        [cleanEmail, cleanUsername, name.trim(), passwordHash,
         'user', role_id, auth.organizationId, role.authority_level ?? 10]
      );
      newUser = userResult.rows[0];
    }

    if (manager_id) {
      transactionStep = 'resolve manager';
      await client.query(
        `INSERT INTO public.staff
           (id, name, role, role_id, status, joined_at, email, position,
            user_id, linked_user_id, organization_id)
         SELECT u.id, u.name, 'CEO', u.role_id, 'active', CURRENT_DATE,
                u.email, 'Chief Executive Officer', u.id, u.id, u.organization_id
           FROM public.users u
          WHERE u.id = $1 AND u.organization_id = $2
            AND (LOWER(u.role) = 'superadmin' OR u.is_superadmin IS TRUE)
            AND NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = u.id AND s.organization_id = u.organization_id)
         ON CONFLICT (id) DO NOTHING`,
        [manager_id, auth.organizationId]
      );
    }

    // Step 2: Create staff record linked to user
    transactionStep = 'create staff record';
    const staffResult = await client.query(
      `INSERT INTO staff
         (name, role, role_id, status, joined_at, notes, email, phone,
          department, department_id, position, salary, salary_currency,
          salary_account_id, manager_id, hire_date, photo_url,
          user_id, linked_user_id, organization_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$18,$19)
       RETURNING *`,
      [
        name.trim(), role.name, role_id, status,
        joined_at || null, notes || null,
        cleanEmail || null, phone || null,
        dept.name, department_id,
        position || null,
        salary ? parseFloat(salary) : null, salary_currency,
        salary_account_id || null, manager_id || null,
        hire_date || null, photo_url || null,
        newUser?.id || null,
        auth.organizationId,
      ]
    );
    newStaff = staffResult.rows[0];

    // Initialize the staff member's UGX salary wallet as part of the same
    // transaction, so payroll can credit it immediately after onboarding.
    transactionStep = 'initialize salary wallet';
    employeeWallet = await ensureEmployeeWallet(client, {
      staffId: newStaff.id,
      organizationId: auth.organizationId,
      currency: 'UGX',
    });

    // Step 3: Back-link user → staff
    if (newUser) {
      transactionStep = 'link user to staff';
      await client.query('UPDATE users SET staff_id = $1 WHERE id = $2 AND organization_id = $3', [newStaff.id, newUser.id, auth.organizationId]);
    }

    // Step 4: staff_roles junction entry
    transactionStep = 'assign staff role';
    await client.query(
      `INSERT INTO staff_roles (staff_id, role_id, organization_id) VALUES ($1,$2,$3) ON CONFLICT (staff_id, role_id) DO NOTHING`,
      [newStaff.id, role_id, auth.organizationId]
    );

    await client.query('COMMIT');
  } catch (txError) {
    await client.query('ROLLBACK');
    client.release();
    await withOrganizationRbac(auth, () => logError('staff', 'create',
      'Atomic staff+user creation failed (transaction rolled back)',
      { code: txError.code || 'UNKNOWN', constraint: txError.constraint || null, step: transactionStep, databaseMessage: txError.message || null },
      auth.userId
    ));
    console.error('[Staff] POST transaction failed:', {
      code: txError.code || 'UNKNOWN',
      constraint: txError.constraint || null,
      step: transactionStep,
      message: txError.message || null,
    });
    if (txError.code === '23505') {
      const detail = txError.detail || '';
      if (detail.includes('username')) return NextResponse.json({ success: false, error: 'Username is already taken.' }, { status: 409 });
      if (detail.includes('email'))    return NextResponse.json({ success: false, error: 'Email is already in use.' }, { status: 409 });
    }
    return NextResponse.json({ success: false, error: 'Failed to create staff member. Transaction rolled back.' }, { status: 500 });
  }

  client.release();

  // ── Audit trail (non-fatal, outside transaction) ────────────────────────────
  try {
    await Promise.all([
      query(
        `INSERT INTO staff_actions (staff_id, action_type, new_role_id, new_role_name, new_authority_level, performed_by)
         VALUES ($1,'hire',$2,$3,$4,$5)`,
        [newStaff.id, role_id, role.name, role.authority_level ?? 10, auth.userId]
      ),
      query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1,'CREATE','staff',$2,$3)`,
        [auth.userId, newStaff.id,
         JSON.stringify({ name: name.trim(), department: dept.name, position: position || null, accountCreated: Boolean(newUser) })]
      ),
    ]);
    dispatch('staff_created', {
      entityType: 'staff', entityId: newStaff.id,
      description: `Staff member "${name.trim()}" was added${newUser ? ' with a user account' : ''}`,
      actorId: auth.userId,
      metadata: { name: name.trim(), department: dept.name, position: position || null },
    });
  } catch { /* audit failures are non-fatal */ }

  return NextResponse.json(
    {
      success: true,
      data: newStaff,
      employee_wallet: employeeWallet,
      user: newUser ? {
        id: newUser.id,
        username: newUser.username,
        email: newUser.email,
        mustResetPassword: true,
      } : null,
      account_created: Boolean(newUser),
    },
    { status: 201 }
  );
}

// PATCH /api/staff — staff.update
export async function PATCH(request) {
  const perm = await requirePermission(request, 'staff.update');
  if (perm instanceof NextResponse) return perm;
  const { auth } = perm;
  const client = await withOrganizationRbac(auth, () => getPool().connect());
  let linkedUserIdToInvalidate = null;
  try {
    const body = await request.json();
    const { id, ...fields } = body;
    if (!id) return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
    const allowed = ['name','role','role_id','status','joined_at','notes','email','phone','department','department_id','position','salary','salary_currency','salary_account_id','manager_id','hire_date','photo_url','is_active','account_status','user_id'];
    const unsupported = Object.keys(fields).filter((field) => !allowed.includes(field));
    if (unsupported.length > 0) {
      return NextResponse.json({ success: false, error: `Unsupported fields: ${unsupported.join(', ')}` }, { status: 400 });
    }
    if (fields.role !== undefined && fields.role_id === undefined) {
      return NextResponse.json({ success: false, error: 'role_id is required when changing a staff role' }, { status: 400 });
    }
    if (fields.role_id !== undefined &&
        (typeof fields.role_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(fields.role_id))) {
      return NextResponse.json({ success: false, error: 'role_id must be a valid role UUID' }, { status: 400 });
    }
    if (fields.manager_id &&
        (typeof fields.manager_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(fields.manager_id))) {
      return NextResponse.json({ success: false, error: 'manager_id must be a valid manager UUID' }, { status: 400 });
    }
    const updates = [];
    const values = [];
    allowed.forEach(f => {
      if (fields[f] !== undefined && !(f === 'role' && fields.role_id !== undefined)) {
        values.push(f === 'manager_id' && fields[f] === '' ? null : fields[f]);
        updates.push(`${f} = $${values.length}`);
      }
    });
    if (updates.length === 0) return NextResponse.json({ success: false, error: 'No fields to update' }, { status: 400 });
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.organization_id', $1, true)", [auth.organizationId]);
    if (fields.manager_id) {
      const manager = await client.query(
        `SELECT EXISTS (SELECT 1 FROM public.staff WHERE id = $1 AND organization_id = $2)
                OR EXISTS (SELECT 1 FROM public.users WHERE id = $1 AND organization_id = $2
                            AND (LOWER(role) = 'superadmin' OR is_superadmin IS TRUE)) AS valid_manager`,
        [fields.manager_id, auth.organizationId]
      );
      if (!manager.rows[0]?.valid_manager) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Selected manager was not found in this organization' }, { status: 400 });
      }
      await client.query(
        `INSERT INTO public.staff
           (id, name, role, role_id, status, joined_at, email, position,
            user_id, linked_user_id, organization_id)
         SELECT u.id, u.name, 'CEO', u.role_id, 'active', CURRENT_DATE,
                u.email, 'Chief Executive Officer', u.id, u.id, u.organization_id
           FROM public.users u
          WHERE u.id = $1 AND u.organization_id = $2
            AND (LOWER(u.role) = 'superadmin' OR u.is_superadmin IS TRUE)
            AND NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = u.id AND s.organization_id = u.organization_id)
         ON CONFLICT (id) DO NOTHING`,
        [fields.manager_id, auth.organizationId]
      );
    }
    const current = await client.query(
      'SELECT id, role_id, user_id, linked_user_id FROM public.staff WHERE id = $1 AND organization_id = $2 FOR UPDATE',
      [id, auth.organizationId]
    );
    if (!current.rows[0]) {
      await client.query('ROLLBACK');
      return NextResponse.json({ success: false, error: 'Staff not found' }, { status: 404 });
    }

    let selectedRole = null;
    if (fields.role_id !== undefined) {
      const roleResult = await client.query(
        'SELECT id, name, authority_level FROM public.roles WHERE id = $1 AND organization_id = $2 AND is_active = true',
        [fields.role_id, auth.organizationId]
      );
      selectedRole = roleResult.rows[0];
      if (!selectedRole) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Role not found in this organization' }, { status: 400 });
      }
      const authorityBlock = await assertAuthorityOver(auth, selectedRole.authority_level ?? 10);
      if (authorityBlock) {
        await client.query('ROLLBACK');
        return authorityBlock;
      }
      values.push(selectedRole.name);
      updates.push(`role = $${values.length}`);
    }

    updates.push('updated_at = NOW()');
    values.push(id, auth.organizationId);
    const result = await client.query(
      `UPDATE public.staff SET ${updates.join(', ')}
        WHERE id = $${values.length - 1} AND organization_id = $${values.length}
        RETURNING *`,
      values
    );
    if (!result.rows[0]) {
      await client.query('ROLLBACK');
      return NextResponse.json({ success: false, error: 'Staff not found' }, { status: 404 });
    }

    if (selectedRole) {
      if (current.rows[0].role_id) {
        await client.query(
          'DELETE FROM public.staff_roles WHERE staff_id = $1 AND role_id = $2 AND organization_id = $3',
          [id, current.rows[0].role_id, auth.organizationId]
        );
      }
      await client.query(
        `INSERT INTO public.staff_roles (staff_id, role_id, assigned_by, organization_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (staff_id, role_id) DO NOTHING`,
        [id, selectedRole.id, auth.userId, auth.organizationId]
      );

      const userId = current.rows[0].linked_user_id || current.rows[0].user_id;
      if (userId) {
        linkedUserIdToInvalidate = userId;
        await client.query(
          `UPDATE public.users
              SET role = $1, role_id = $2, authority_level = $3, updated_at = NOW()
            WHERE id = $4 AND organization_id = $5`,
          ['user', selectedRole.id, selectedRole.authority_level ?? 10, userId, auth.organizationId]
        );
      }
    }

    await client.query(
      `INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5)`,
      [auth.userId, 'UPDATE', 'staff', id, JSON.stringify(fields)]
    );
    await client.query('COMMIT');
    if (linkedUserIdToInvalidate) invalidatePermissionCache(linkedUserIdToInvalidate);
    return NextResponse.json({ success: true, data: result.rows[0] });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (rollbackError) {
      console.error('[Staff] PATCH rollback failed:', rollbackError);
    }
    console.error('[Staff] PATCH error:', error);
    return NextResponse.json({ success: false, error: 'Failed to update staff member' }, { status: 500 });
  } finally {
    client.release();
  }
}

// DELETE /api/staff — staff.delete
export async function DELETE(request) {
  const perm = await requirePermission(request, 'staff.delete');
  if (perm instanceof NextResponse) return perm;
  try {
    const auth = await verifyAuth(request);
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return NextResponse.json({ success: false, error: 'id required' }, { status: 400 });
    const reports = await query(`SELECT COUNT(*) FROM staff WHERE manager_id = $1`, [id]);
    if (parseInt(reports.rows[0].count) > 0) {
      return NextResponse.json({ success: false, error: 'Cannot delete: other staff members report to this person' }, { status: 409 });
    }
    await query(`DELETE FROM staff WHERE id=$1`, [id]);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ success: false, error: 'Failed to delete staff member' }, { status: 500 });
  }
}
