import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getPool, query } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function canAccessBeneficiary(beneficiary, permission) {
  return permission.dataScope === 'GLOBAL' || beneficiary.created_by === permission.auth.userId ||
    beneficiary.assigned_officer_id === permission.auth.userId;
}

function householdScope(permission) {
  if (permission.dataScope === 'GLOBAL') return { clause: '', params: [] };
  return {
    clause: ` AND (h.created_by = $2 OR h.assigned_officer_id = $2 OR EXISTS (
      SELECT 1 FROM public.community_household_members hm
      JOIN public.community_beneficiaries b
        ON b.organization_id = hm.organization_id AND b.id = hm.beneficiary_id
      WHERE hm.organization_id = h.organization_id AND hm.household_id = h.id AND hm.left_at IS NULL
        AND (b.created_by = $2 OR b.assigned_officer_id = $2)
    ))`,
    params: [permission.auth.userId],
  };
}

export async function GET(request) {
  try {
    const permission = await requirePermission(request, 'households.view');
    if (permission instanceof NextResponse) return permission;
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const { searchParams } = new URL(request.url);
      const search = (searchParams.get('search') || '').trim().slice(0, 120);
      const page = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(searchParams.get('limit') || '25', 10) || 25));
      const scope = householdScope(permission);
      const memberScope = permission.dataScope === 'GLOBAL' ? '' : ' AND (b.created_by = $2 OR b.assigned_officer_id = $2)';
      const params = [permission.auth.organizationId, ...scope.params];
      let where = `h.organization_id = $1 AND h.archived_at IS NULL${scope.clause}`;
      if (search) {
        params.push(`%${search}%`);
        where += ` AND (h.household_number ILIKE $${params.length} OR h.household_name ILIKE $${params.length}
          OR h.primary_contact_name ILIKE $${params.length} OR h.primary_contact_phone ILIKE $${params.length}
          OR h.district ILIKE $${params.length} OR h.village ILIKE $${params.length})`;
      }
      const count = await query(
        `SELECT COUNT(*)::integer AS total FROM public.community_households h WHERE ${where}`,
        params
      );
      const result = await query(
        `SELECT h.id, h.household_number, h.household_name, h.primary_contact_name,
                h.primary_contact_phone, h.country, h.district, h.sub_county, h.parish,
                h.village, h.status, h.created_at,
                (SELECT COUNT(*)::integer FROM public.community_household_members hm
                  JOIN public.community_beneficiaries b
                    ON b.organization_id = hm.organization_id AND b.id = hm.beneficiary_id
                  WHERE hm.organization_id = h.organization_id AND hm.household_id = h.id AND hm.left_at IS NULL${memberScope}) AS member_count,
                (SELECT jsonb_build_object('id', b.id, 'name', concat_ws(' ', b.first_name, b.middle_name, b.last_name),
                                           'beneficiary_number', b.beneficiary_number)
                   FROM public.community_household_members hm
                   JOIN public.community_beneficiaries b
                     ON b.organization_id = hm.organization_id AND b.id = hm.beneficiary_id
                  WHERE hm.organization_id = h.organization_id AND hm.household_id = h.id
                    AND hm.left_at IS NULL AND hm.is_head = TRUE${memberScope} LIMIT 1) AS household_head
           FROM public.community_households h
          WHERE ${where}
          ORDER BY h.created_at DESC, h.id
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, (page - 1) * limit]
      );
      return NextResponse.json({ success: true, data: result.rows,
        pagination: { page, limit, total: count.rows[0]?.total || 0, totalPages: Math.ceil(Number(count.rows[0]?.total || 0) / limit) } }, NO_STORE);
    });
  } catch (error) {
    console.error('[Community households] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load households' }, { status: 500, ...NO_STORE });
  }
}

export async function POST(request) {
  try {
    const permission = await requirePermission(request, 'households.create');
    if (permission instanceof NextResponse) return permission;
    const body = await request.json();
    const headId = String(body.head_beneficiary_id || '').trim() || null;
    const needs = Array.isArray(body.identified_needs)
      ? [...new Set(body.identified_needs.map((value) => String(value).trim()).filter(Boolean))].slice(0, 30) : [];
    if (headId && !UUID_PATTERN.test(headId)) return NextResponse.json({ success: false, error: 'Select a valid household head' }, { status: 400 });
    if (headId) {
      const membershipPermission = await requirePermission(request, 'households.members_manage');
      if (membershipPermission instanceof NextResponse) return membershipPermission;
      const beneficiaryPermission = await requirePermission(request, 'beneficiaries.view');
      if (beneficiaryPermission instanceof NextResponse) return beneficiaryPermission;
    }
    if (needs.length && needs.some((need) => need.length > 240)) return NextResponse.json({ success: false, error: 'Each household need must be under 240 characters' }, { status: 400 });
    if (needs.length) {
      const sensitive = await requirePermission(request, 'beneficiaries.sensitive_view');
      if (sensitive instanceof NextResponse) return NextResponse.json({ success: false, error: 'Restricted access is required to record household needs' }, { status: 403, ...NO_STORE });
    }

    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      if (headId) {
        const headResult = await query(
          `SELECT id, created_by, assigned_officer_id FROM public.community_beneficiaries
            WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL`,
          [permission.auth.organizationId, headId]
        );
        const head = headResult.rows[0];
        if (!head || !canAccessBeneficiary(head, permission)) return NextResponse.json({ success: false, error: 'Beneficiary is unavailable in your assigned scope' }, { status: 404, ...NO_STORE });
      }

      const id = randomUUID();
      const householdNumber = `HHD-${randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const created = await client.query(
          `INSERT INTO public.community_households
            (id, organization_id, household_number, household_name, primary_contact_name, primary_contact_phone,
             country, district, sub_county, parish, village, location_description, identified_needs, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $14)
           RETURNING id, household_number, household_name, status, created_at`,
          [id, permission.auth.organizationId, householdNumber,
            String(body.household_name || '').trim() || null,
            String(body.primary_contact_name || '').trim() || null,
            String(body.primary_contact_phone || '').trim() || null,
            String(body.country || '').trim() || null, String(body.district || '').trim() || null,
            String(body.sub_county || '').trim() || null, String(body.parish || '').trim() || null,
            String(body.village || '').trim() || null, String(body.location_description || '').trim() || null,
            JSON.stringify(needs), permission.auth.userId]
        );
        if (headId) {
          await client.query(
            `INSERT INTO public.community_household_members
              (organization_id, household_id, beneficiary_id, relationship_to_head, is_head, assigned_by)
             VALUES ($1, $2, $3, 'Self', TRUE, $4)`,
            [permission.auth.organizationId, id, headId, permission.auth.userId]
          );
        }
        await client.query(
          `INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id)
           VALUES ($1, $2, 'household.register', 'household', $3)`,
          [permission.auth.organizationId, permission.auth.userId, id]
        );
        await client.query('COMMIT');
        return NextResponse.json({ success: true, data: created.rows[0] }, { status: 201, ...NO_STORE });
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (error.code === '23505') return NextResponse.json({ success: false, error: 'This beneficiary already belongs to an active household. Remove them from it before moving them.' }, { status: 409, ...NO_STORE });
        throw error;
      } finally {
        client.release();
      }
    });
  } catch (error) {
    console.error('[Community households] POST error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not register household' }, { status: 500, ...NO_STORE });
  }
}
