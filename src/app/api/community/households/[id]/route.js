import { NextResponse } from 'next/server';
import { getPool, query } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function readHousehold(organizationId, householdId, permission) {
  const params = [organizationId, householdId];
  let scope = '';
  if (permission.dataScope !== 'GLOBAL') {
    params.push(permission.auth.userId);
    scope = ` AND (h.created_by = $3 OR h.assigned_officer_id = $3 OR EXISTS (
      SELECT 1 FROM public.community_household_members x
      JOIN public.community_beneficiaries bx ON bx.organization_id = x.organization_id AND bx.id = x.beneficiary_id
      WHERE x.organization_id = h.organization_id AND x.household_id = h.id AND x.left_at IS NULL
        AND (bx.created_by = $3 OR bx.assigned_officer_id = $3)
    ))`;
  }
  const householdResult = await query(
    `SELECT h.* FROM public.community_households h
      WHERE h.organization_id = $1 AND h.id = $2 AND h.archived_at IS NULL${scope}`,
    params
  );
  return householdResult.rows[0] || null;
}

function memberScope(permission, alias = 'b') {
  return permission.dataScope === 'GLOBAL' ? '' : ` AND (${alias}.created_by = $3 OR ${alias}.assigned_officer_id = $3)`;
}

export async function GET(request, { params }) {
  try {
    const permission = await requirePermission(request, 'households.view');
    if (permission instanceof NextResponse) return permission;
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ success: false, error: 'Household not found' }, { status: 404, ...NO_STORE });
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const household = await readHousehold(permission.auth.organizationId, id, permission);
      if (!household) return NextResponse.json({ success: false, error: 'Household not found' }, { status: 404, ...NO_STORE });
      const memberParams = permission.dataScope === 'GLOBAL'
        ? [permission.auth.organizationId, id]
        : [permission.auth.organizationId, id, permission.auth.userId];
      const members = await query(
        `SELECT hm.id AS membership_id, hm.beneficiary_id, hm.relationship_to_head, hm.is_head,
                hm.joined_at, hm.left_at, b.beneficiary_number, b.first_name, b.middle_name,
                b.last_name, b.status AS beneficiary_status, b.phone, b.village, b.district
           FROM public.community_household_members hm
           JOIN public.community_beneficiaries b
             ON b.organization_id = hm.organization_id AND b.id = hm.beneficiary_id
          WHERE hm.organization_id = $1 AND hm.household_id = $2${memberScope(permission)}
          ORDER BY hm.left_at NULLS FIRST, hm.is_head DESC, hm.joined_at`,
        memberParams
      );
      const sensitive = await requirePermission(request, 'beneficiaries.sensitive_view');
      if (sensitive instanceof NextResponse) delete household.identified_needs;
      await query(
        `INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id)
         VALUES ($1, $2, 'household.profile_view', 'household', $3)`,
        [permission.auth.organizationId, permission.auth.userId, id]
      );
      const history = await query(
        `SELECT id, action, created_at FROM public.community_audit_events
          WHERE organization_id = $1 AND entity_type = 'household' AND entity_id = $2
          ORDER BY created_at DESC LIMIT 30`,
        [permission.auth.organizationId, id]
      );
      return NextResponse.json({ success: true, data: household, members: members.rows, history: history.rows }, NO_STORE);
    });
  } catch (error) {
    console.error('[Community household] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load household profile' }, { status: 500, ...NO_STORE });
  }
}

export async function PATCH(request, { params }) {
  try {
    const permission = await requirePermission(request, 'households.update');
    if (permission instanceof NextResponse) return permission;
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ success: false, error: 'Household not found' }, { status: 404, ...NO_STORE });
    const body = await request.json();
    const needs = body.identified_needs === undefined ? undefined : Array.isArray(body.identified_needs)
      ? [...new Set(body.identified_needs.map((item) => String(item).trim()).filter(Boolean))].slice(0, 30) : null;
    if (needs === null || needs?.some((need) => need.length > 240)) return NextResponse.json({ success: false, error: 'Household needs must be a list of short descriptions' }, { status: 400 });
    if (needs !== undefined) {
      const sensitive = await requirePermission(request, 'beneficiaries.sensitive_view');
      if (sensitive instanceof NextResponse) return NextResponse.json({ success: false, error: 'Restricted access is required to update household needs' }, { status: 403, ...NO_STORE });
    }
    const status = body.status === undefined ? null : String(body.status);
    if (status !== null && !['active', 'inactive'].includes(status)) return NextResponse.json({ success: false, error: 'Choose active or inactive status' }, { status: 400 });

    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const existing = await readHousehold(permission.auth.organizationId, id, permission);
      if (!existing) return NextResponse.json({ success: false, error: 'Household not found' }, { status: 404, ...NO_STORE });
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const updated = await client.query(
          `UPDATE public.community_households SET
             household_name = CASE WHEN $3::boolean THEN $4 ELSE household_name END,
             primary_contact_name = CASE WHEN $5::boolean THEN $6 ELSE primary_contact_name END,
             primary_contact_phone = CASE WHEN $7::boolean THEN $8 ELSE primary_contact_phone END,
             country = CASE WHEN $9::boolean THEN $10 ELSE country END,
             district = CASE WHEN $11::boolean THEN $12 ELSE district END,
             sub_county = CASE WHEN $13::boolean THEN $14 ELSE sub_county END,
             parish = CASE WHEN $15::boolean THEN $16 ELSE parish END,
             village = CASE WHEN $17::boolean THEN $18 ELSE village END,
             location_description = CASE WHEN $19::boolean THEN $20 ELSE location_description END,
             identified_needs = CASE WHEN $21::boolean THEN $22::jsonb ELSE identified_needs END,
             status = COALESCE($23, status), updated_by = $24, updated_at = NOW()
           WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL
           RETURNING id, household_number, household_name, status, updated_at`,
          [permission.auth.organizationId, id,
            body.household_name !== undefined, body.household_name === undefined ? null : (String(body.household_name).trim() || null),
            body.primary_contact_name !== undefined, body.primary_contact_name === undefined ? null : (String(body.primary_contact_name).trim() || null),
            body.primary_contact_phone !== undefined, body.primary_contact_phone === undefined ? null : (String(body.primary_contact_phone).trim() || null),
            body.country !== undefined, body.country === undefined ? null : (String(body.country).trim() || null),
            body.district !== undefined, body.district === undefined ? null : (String(body.district).trim() || null),
            body.sub_county !== undefined, body.sub_county === undefined ? null : (String(body.sub_county).trim() || null),
            body.parish !== undefined, body.parish === undefined ? null : (String(body.parish).trim() || null),
            body.village !== undefined, body.village === undefined ? null : (String(body.village).trim() || null),
            body.location_description !== undefined, body.location_description === undefined ? null : (String(body.location_description).trim() || null),
            needs !== undefined, needs === undefined ? null : JSON.stringify(needs), status, permission.auth.userId]
        );
        if (!updated.rows[0]) {
          await client.query('ROLLBACK');
          return NextResponse.json({ success: false, error: 'Household not found' }, { status: 404, ...NO_STORE });
        }
        await client.query(
          `INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id)
           VALUES ($1, $2, 'household.update', 'household', $3)`,
          [permission.auth.organizationId, permission.auth.userId, id]
        );
        await client.query('COMMIT');
        return NextResponse.json({ success: true, data: updated.rows[0] }, NO_STORE);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { client.release(); }
    });
  } catch (error) {
    console.error('[Community household] PATCH error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not update household profile' }, { status: 500, ...NO_STORE });
  }
}

export async function DELETE(request, { params }) {
  try {
    const permission = await requirePermission(request, 'households.archive');
    if (permission instanceof NextResponse) return permission;
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ success: false, error: 'Household not found' }, { status: 404, ...NO_STORE });
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const existing = await readHousehold(permission.auth.organizationId, id, permission);
      if (!existing) return NextResponse.json({ success: false, error: 'Household not found' }, { status: 404, ...NO_STORE });
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const archived = await client.query(
          `UPDATE public.community_households
              SET status = 'archived', archived_at = NOW(), updated_by = $3, updated_at = NOW()
            WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL
            RETURNING id, household_number`,
          [permission.auth.organizationId, id, permission.auth.userId]
        );
        await client.query(
          `INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id)
           VALUES ($1, $2, 'household.archive', 'household', $3)`,
          [permission.auth.organizationId, permission.auth.userId, id]
        );
        await client.query('COMMIT');
        return NextResponse.json({ success: true, data: archived.rows[0] }, NO_STORE);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { client.release(); }
    });
  } catch (error) {
    console.error('[Community household] DELETE error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not archive household' }, { status: 500, ...NO_STORE });
  }
}
