import { NextResponse } from 'next/server';
import { getPool, query } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function canAccessHousehold(organizationId, householdId, permission) {
  const params = [organizationId, householdId];
  const scope = permission.dataScope === 'GLOBAL' ? '' : ` AND (h.created_by = $3 OR h.assigned_officer_id = $3 OR EXISTS (
    SELECT 1 FROM public.community_household_members hm
    JOIN public.community_beneficiaries b ON b.organization_id = hm.organization_id AND b.id = hm.beneficiary_id
    WHERE hm.organization_id = h.organization_id AND hm.household_id = h.id AND hm.left_at IS NULL
      AND (b.created_by = $3 OR b.assigned_officer_id = $3)
  ))`;
  if (permission.dataScope !== 'GLOBAL') params.push(permission.auth.userId);
  const result = await query(
    `SELECT h.id FROM public.community_households h
      WHERE h.organization_id = $1 AND h.id = $2 AND h.archived_at IS NULL${scope}`,
    params
  );
  return Boolean(result.rows[0]);
}

export async function POST(request, { params }) {
  try {
    const permission = await requirePermission(request, 'households.members_manage');
    if (permission instanceof NextResponse) return permission;
    const beneficiaryPermission = await requirePermission(request, 'beneficiaries.view');
    if (beneficiaryPermission instanceof NextResponse) return beneficiaryPermission;
    const { id: householdId } = await params;
    if (!UUID_PATTERN.test(householdId)) return NextResponse.json({ success: false, error: 'Household not found' }, { status: 404, ...NO_STORE });
    const body = await request.json();
    const beneficiaryId = String(body.beneficiary_id || '').trim();
    const isHead = body.is_head === true;
    if (!UUID_PATTERN.test(beneficiaryId)) return NextResponse.json({ success: false, error: 'Select a valid beneficiary' }, { status: 400 });
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      if (!await canAccessHousehold(permission.auth.organizationId, householdId, permission)) {
        return NextResponse.json({ success: false, error: 'Household not found' }, { status: 404, ...NO_STORE });
      }
      const beneficiaryResult = await query(
        `SELECT id, created_by, assigned_officer_id FROM public.community_beneficiaries
          WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL`,
        [permission.auth.organizationId, beneficiaryId]
      );
      const beneficiary = beneficiaryResult.rows[0];
      if (!beneficiary || (permission.dataScope !== 'GLOBAL' && beneficiary.created_by !== permission.auth.userId && beneficiary.assigned_officer_id !== permission.auth.userId)) {
        return NextResponse.json({ success: false, error: 'Beneficiary is unavailable in your assigned scope' }, { status: 404, ...NO_STORE });
      }
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        if (isHead) {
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
        const membership = await client.query(
          `INSERT INTO public.community_household_members
            (organization_id, household_id, beneficiary_id, relationship_to_head, is_head, assigned_by)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id AS membership_id, beneficiary_id, relationship_to_head, is_head, joined_at`,
          [permission.auth.organizationId, householdId, beneficiaryId,
            String(body.relationship_to_head || '').trim() || null, isHead, permission.auth.userId]
        );
        await client.query(
          `INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)
           VALUES ($1, $2, 'household.member_add', 'household', $3, $4::jsonb)`,
          [permission.auth.organizationId, permission.auth.userId, householdId,
            JSON.stringify({ beneficiary_id: beneficiaryId, is_head: isHead })]
        );
        await client.query('COMMIT');
        return NextResponse.json({ success: true, data: membership.rows[0] }, { status: 201, ...NO_STORE });
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (error.code === '23505') return NextResponse.json({ success: false, error: 'This beneficiary is already an active member of a household. Remove them from that household before moving them.' }, { status: 409, ...NO_STORE });
        throw error;
      } finally { client.release(); }
    });
  } catch (error) {
    console.error('[Community household members] POST error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not add household member' }, { status: 500, ...NO_STORE });
  }
}
