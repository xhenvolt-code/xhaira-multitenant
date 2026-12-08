import { NextResponse } from 'next/server';
import { getPool, query } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function getScopedMembership(organizationId, householdId, membershipId, permission) {
  const params = [organizationId, householdId, membershipId];
  const scope = permission.dataScope === 'GLOBAL' ? '' : ' AND (b.created_by = $4 OR b.assigned_officer_id = $4)';
  if (permission.dataScope !== 'GLOBAL') params.push(permission.auth.userId);
  const result = await query(
    `SELECT hm.id, hm.beneficiary_id, hm.is_head
       FROM public.community_household_members hm
       JOIN public.community_beneficiaries b
         ON b.organization_id = hm.organization_id AND b.id = hm.beneficiary_id
      WHERE hm.organization_id = $1 AND hm.household_id = $2 AND hm.id = $3
        AND hm.left_at IS NULL${scope}`,
    params
  );
  return result.rows[0] || null;
}

async function verifyHousehold(organizationId, householdId, permission) {
  const params = [organizationId, householdId];
  let scope = '';
  if (permission.dataScope !== 'GLOBAL') {
    params.push(permission.auth.userId);
    scope = ` AND (h.created_by = $3 OR h.assigned_officer_id = $3 OR EXISTS (
      SELECT 1 FROM public.community_household_members hm
      JOIN public.community_beneficiaries b ON b.organization_id = hm.organization_id AND b.id = hm.beneficiary_id
      WHERE hm.organization_id = h.organization_id AND hm.household_id = h.id AND hm.left_at IS NULL
        AND (b.created_by = $3 OR b.assigned_officer_id = $3)
    ))`;
  }
  const result = await query(
    `SELECT h.id FROM public.community_households h
      WHERE h.organization_id = $1 AND h.id = $2 AND h.archived_at IS NULL${scope}`,
    params
  );
  return Boolean(result.rows[0]);
}

export async function PATCH(request, { params }) {
  try {
    const permission = await requirePermission(request, 'households.members_manage');
    if (permission instanceof NextResponse) return permission;
    const { id: householdId, membershipId } = await params;
    if (!UUID_PATTERN.test(householdId) || !UUID_PATTERN.test(membershipId)) return NextResponse.json({ success: false, error: 'Household member not found' }, { status: 404, ...NO_STORE });
    const body = await request.json();
    if (body.is_head !== undefined && typeof body.is_head !== 'boolean') return NextResponse.json({ success: false, error: 'is_head must be true or false' }, { status: 400 });
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      if (!await verifyHousehold(permission.auth.organizationId, householdId, permission)) return NextResponse.json({ success: false, error: 'Household not found' }, { status: 404, ...NO_STORE });
      if (!await getScopedMembership(permission.auth.organizationId, householdId, membershipId, permission)) return NextResponse.json({ success: false, error: 'Household member not found' }, { status: 404, ...NO_STORE });
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        if (body.is_head === true) {
          if (permission.dataScope !== 'GLOBAL') {
            const currentHead = await client.query(
              `SELECT b.created_by, b.assigned_officer_id
                 FROM public.community_household_members hm
                 JOIN public.community_beneficiaries b
                   ON b.organization_id = hm.organization_id AND b.id = hm.beneficiary_id
                WHERE hm.organization_id = $1 AND hm.household_id = $2
                  AND hm.left_at IS NULL AND hm.is_head = TRUE LIMIT 1`,
              [permission.auth.organizationId, householdId]
            );
            const previous = currentHead.rows[0];
            if (previous && previous.created_by !== permission.auth.userId && previous.assigned_officer_id !== permission.auth.userId) {
              await client.query('ROLLBACK');
              return NextResponse.json({ success: false, error: 'You cannot change the household head outside your assigned beneficiary scope' }, { status: 403, ...NO_STORE });
            }
          }
          await client.query(
            `UPDATE public.community_household_members SET is_head = FALSE
              WHERE organization_id = $1 AND household_id = $2 AND left_at IS NULL`,
            [permission.auth.organizationId, householdId]
          );
        }
        const updated = await client.query(
          `UPDATE public.community_household_members SET
             relationship_to_head = CASE WHEN $4::boolean THEN $5 ELSE relationship_to_head END,
             is_head = CASE WHEN $6::boolean THEN $7 ELSE is_head END
           WHERE organization_id = $1 AND household_id = $2 AND id = $3 AND left_at IS NULL
           RETURNING id AS membership_id, beneficiary_id, relationship_to_head, is_head, joined_at`,
          [permission.auth.organizationId, householdId, membershipId,
            body.relationship_to_head !== undefined,
            body.relationship_to_head === undefined ? null : (String(body.relationship_to_head).trim() || null),
            body.is_head !== undefined, body.is_head === true]
        );
        await client.query(
          `INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)
           VALUES ($1, $2, 'household.member_update', 'household', $3, $4::jsonb)`,
          [permission.auth.organizationId, permission.auth.userId, householdId,
            JSON.stringify({ membership_id: membershipId, is_head: body.is_head })]
        );
        await client.query('COMMIT');
        return NextResponse.json({ success: true, data: updated.rows[0] }, NO_STORE);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { client.release(); }
    });
  } catch (error) {
    console.error('[Community household member] PATCH error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not update household member' }, { status: 500, ...NO_STORE });
  }
}

export async function DELETE(request, { params }) {
  try {
    const permission = await requirePermission(request, 'households.members_manage');
    if (permission instanceof NextResponse) return permission;
    const { id: householdId, membershipId } = await params;
    if (!UUID_PATTERN.test(householdId) || !UUID_PATTERN.test(membershipId)) return NextResponse.json({ success: false, error: 'Household member not found' }, { status: 404, ...NO_STORE });
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      if (!await verifyHousehold(permission.auth.organizationId, householdId, permission)) return NextResponse.json({ success: false, error: 'Household not found' }, { status: 404, ...NO_STORE });
      if (!await getScopedMembership(permission.auth.organizationId, householdId, membershipId, permission)) return NextResponse.json({ success: false, error: 'Household member not found' }, { status: 404, ...NO_STORE });
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const removed = await client.query(
          `UPDATE public.community_household_members
              SET left_at = NOW(), is_head = FALSE
            WHERE organization_id = $1 AND household_id = $2 AND id = $3 AND left_at IS NULL
            RETURNING id AS membership_id, beneficiary_id`,
          [permission.auth.organizationId, householdId, membershipId]
        );
        await client.query(
          `INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)
           VALUES ($1, $2, 'household.member_remove', 'household', $3, $4::jsonb)`,
          [permission.auth.organizationId, permission.auth.userId, householdId,
            JSON.stringify({ membership_id: membershipId, beneficiary_id: removed.rows[0]?.beneficiary_id })]
        );
        await client.query('COMMIT');
        return NextResponse.json({ success: true, data: removed.rows[0] }, NO_STORE);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { client.release(); }
    });
  } catch (error) {
    console.error('[Community household member] DELETE error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not remove household member' }, { status: 500, ...NO_STORE });
  }
}
