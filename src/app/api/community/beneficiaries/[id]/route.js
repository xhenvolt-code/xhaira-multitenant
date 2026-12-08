import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_STATUSES = new Set([
  'draft', 'pending_verification', 'active', 'under_assessment', 'receiving_support',
  'temporarily_inactive', 'referred', 'exited', 'deceased',
]);
const isValidIsoDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

async function readProfile(organizationId, id) {
  const result = await query(
    `SELECT b.*,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name)
                        FROM public.community_beneficiary_category_links cbl
                        JOIN public.community_beneficiary_categories c
                          ON c.organization_id = cbl.organization_id AND c.id = cbl.category_id
                       WHERE cbl.organization_id = b.organization_id AND cbl.beneficiary_id = b.id), '[]'::jsonb) AS categories
       FROM public.community_beneficiaries b
      WHERE b.organization_id = $1 AND b.id = $2 AND b.archived_at IS NULL`,
    [organizationId, id]
  );
  return result.rows[0] || null;
}

function canAccessProfile(profile, permission) {
  return permission.dataScope === 'GLOBAL' || profile.created_by === permission.auth.userId ||
    profile.assigned_officer_id === permission.auth.userId;
}

export async function GET(request, { params }) {
  try {
    const permission = await requirePermission(request, 'beneficiaries.view');
    if (permission instanceof NextResponse) return permission;
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ success: false, error: 'Beneficiary not found' }, { status: 404, ...NO_STORE });
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const profile = await readProfile(permission.auth.organizationId, id);
      if (!profile || !canAccessProfile(profile, permission)) return NextResponse.json({ success: false, error: 'Beneficiary not found' }, { status: 404, ...NO_STORE });
      const sensitivePermission = await requirePermission(request, 'beneficiaries.sensitive_view');
      if (sensitivePermission instanceof NextResponse) {
        delete profile.notes;
        delete profile.custom_fields;
      }
      await query(
        `INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id)
         VALUES ($1, $2, 'beneficiary.profile_view', 'beneficiary', $3)`,
        [permission.auth.organizationId, permission.auth.userId, id]
      );
      const history = await query(
        `SELECT id, action, created_at FROM public.community_audit_events
          WHERE organization_id = $1 AND entity_type = 'beneficiary' AND entity_id = $2
          ORDER BY created_at DESC LIMIT 30`,
        [permission.auth.organizationId, id]
      );
      const availableCategories = await query(
        `SELECT id, name FROM public.community_beneficiary_categories
          WHERE organization_id = $1 AND is_active = TRUE ORDER BY name`,
        [permission.auth.organizationId]
      );
      return NextResponse.json({ success: true, data: profile, history: history.rows, availableCategories: availableCategories.rows }, NO_STORE);
    });
  } catch (error) {
    console.error('[Community beneficiary] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load beneficiary profile' }, { status: 500, ...NO_STORE });
  }
}

export async function PATCH(request, { params }) {
  try {
    const permission = await requirePermission(request, 'beneficiaries.update');
    if (permission instanceof NextResponse) return permission;
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ success: false, error: 'Beneficiary not found' }, { status: 404, ...NO_STORE });
    const body = await request.json();
    if (body.notes !== undefined) {
      const sensitivePermission = await requirePermission(request, 'beneficiaries.sensitive_view');
      if (sensitivePermission instanceof NextResponse) {
        return NextResponse.json({ success: false, error: 'You need restricted beneficiary access to change profile notes' }, { status: 403, ...NO_STORE });
      }
    }
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const existing = await readProfile(permission.auth.organizationId, id);
      if (!existing || !canAccessProfile(existing, permission)) return NextResponse.json({ success: false, error: 'Beneficiary not found' }, { status: 404, ...NO_STORE });
      const firstName = body.first_name === undefined ? existing.first_name : String(body.first_name).trim();
      if (!firstName) return NextResponse.json({ success: false, error: 'First name is required' }, { status: 400 });
      const dateOfBirth = body.date_of_birth === undefined ? existing.date_of_birth : (String(body.date_of_birth || '').trim() || null);
      const registrationDate = body.registration_date === undefined || !String(body.registration_date || '').trim()
        ? existing.registration_date : String(body.registration_date).trim();
      const estimatedAge = body.estimated_age === undefined ? existing.estimated_age : (body.estimated_age === '' || body.estimated_age == null ? null : Number(body.estimated_age));
      if (dateOfBirth && (!isValidIsoDate(String(dateOfBirth).slice(0, 10)) || String(dateOfBirth).slice(0, 10) > new Date().toISOString().slice(0, 10))) {
        return NextResponse.json({ success: false, error: 'Date of birth must be valid and not in the future' }, { status: 400 });
      }
      if (registrationDate && (!isValidIsoDate(String(registrationDate).slice(0, 10)) || String(registrationDate).slice(0, 10) > new Date().toISOString().slice(0, 10))) {
        return NextResponse.json({ success: false, error: 'Registration date must be valid and not in the future' }, { status: 400 });
      }
      if (dateOfBirth && estimatedAge !== null) return NextResponse.json({ success: false, error: 'Enter either date of birth or estimated age' }, { status: 400 });
      if (estimatedAge !== null && (!Number.isInteger(estimatedAge) || estimatedAge < 0 || estimatedAge > 130)) {
        return NextResponse.json({ success: false, error: 'Estimated age must be between 0 and 130' }, { status: 400 });
      }
      const status = body.status === undefined ? existing.status : String(body.status);
      if (!ALLOWED_STATUSES.has(status)) return NextResponse.json({ success: false, error: 'Choose a valid beneficiary status' }, { status: 400 });
      const customFields = body.custom_fields === undefined ? existing.custom_fields : body.custom_fields;
      if (!customFields || typeof customFields !== 'object' || Array.isArray(customFields) || JSON.stringify(customFields).length > 20000) {
        return NextResponse.json({ success: false, error: 'Additional details must be a small JSON object' }, { status: 400 });
      }
      if (body.custom_fields !== undefined && Object.keys(customFields).length) {
        const sensitivePermission = await requirePermission(request, 'beneficiaries.sensitive_view');
        if (sensitivePermission instanceof NextResponse) {
          return NextResponse.json({ success: false, error: 'You need restricted beneficiary access to change additional profile fields' }, { status: 403, ...NO_STORE });
        }
      }
      const categoryIds = body.category_ids === undefined ? null : Array.isArray(body.category_ids)
        ? [...new Set(body.category_ids.map(String))].slice(0, 20) : null;
      if (body.category_ids !== undefined && categoryIds === null) {
        return NextResponse.json({ success: false, error: 'Beneficiary categories must be a list' }, { status: 400 });
      }
      if (categoryIds?.some((categoryId) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(categoryId))) {
        return NextResponse.json({ success: false, error: 'One or more beneficiary categories are invalid' }, { status: 400 });
      }
      if (categoryIds) {
        const validCategories = await query(
          `SELECT COUNT(*)::integer AS count FROM public.community_beneficiary_categories
            WHERE organization_id = $1 AND id = ANY($2::uuid[]) AND is_active = TRUE`,
          [permission.auth.organizationId, categoryIds]
        );
        if (validCategories.rows[0]?.count !== categoryIds.length) {
          return NextResponse.json({ success: false, error: 'One or more beneficiary categories are unavailable' }, { status: 400 });
        }
      }
      const client = await getPool().connect();
      try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE public.community_beneficiaries SET
           first_name = $3, middle_name = $4, last_name = $5, preferred_name = $6,
           date_of_birth = $7::date, estimated_age = $8, gender = $9, phone = $10,
           alternative_phone = $11, email = $12, guardian_name = $13,
           guardian_relationship = $14, guardian_phone = $15, country = $16,
           district = $17, sub_county = $18, parish = $19, village = $20,
           location_description = $21, photo_url = $22, status = $23, registration_date = $24::date,
           notes = $25, custom_fields = $26::jsonb, updated_by = $27, updated_at = NOW()
         WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL
         RETURNING id, beneficiary_number, first_name, middle_name, last_name, status, updated_at`,
        [permission.auth.organizationId, id, firstName,
          body.middle_name === undefined ? existing.middle_name : (String(body.middle_name).trim() || null),
          body.last_name === undefined ? existing.last_name : (String(body.last_name).trim() || null),
          body.preferred_name === undefined ? existing.preferred_name : (String(body.preferred_name).trim() || null),
          dateOfBirth, estimatedAge,
          body.gender === undefined ? existing.gender : (String(body.gender).trim() || null),
          body.phone === undefined ? existing.phone : (String(body.phone).trim() || null),
          body.alternative_phone === undefined ? existing.alternative_phone : (String(body.alternative_phone).trim() || null),
          body.email === undefined ? existing.email : (String(body.email).trim() || null),
          body.guardian_name === undefined ? existing.guardian_name : (String(body.guardian_name).trim() || null),
          body.guardian_relationship === undefined ? existing.guardian_relationship : (String(body.guardian_relationship).trim() || null),
          body.guardian_phone === undefined ? existing.guardian_phone : (String(body.guardian_phone).trim() || null),
          body.country === undefined ? existing.country : (String(body.country).trim() || null),
          body.district === undefined ? existing.district : (String(body.district).trim() || null),
          body.sub_county === undefined ? existing.sub_county : (String(body.sub_county).trim() || null),
          body.parish === undefined ? existing.parish : (String(body.parish).trim() || null),
          body.village === undefined ? existing.village : (String(body.village).trim() || null),
          body.location_description === undefined ? existing.location_description : (String(body.location_description).trim() || null),
          body.photo_url === undefined ? existing.photo_url : (String(body.photo_url).trim() || null),
          status, registrationDate,
          body.notes === undefined ? existing.notes : (String(body.notes).trim() || null),
          JSON.stringify(customFields), permission.auth.userId]
      );
      if (!updated.rows[0]) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Beneficiary not found' }, { status: 404, ...NO_STORE });
      }
      if (categoryIds !== null) {
        await client.query(
          `DELETE FROM public.community_beneficiary_category_links
            WHERE organization_id = $1 AND beneficiary_id = $2`,
          [permission.auth.organizationId, id]
        );
        if (categoryIds.length) {
          const linked = await client.query(
            `INSERT INTO public.community_beneficiary_category_links (organization_id, beneficiary_id, category_id, created_by)
             SELECT $1, $2, id, $3 FROM public.community_beneficiary_categories
              WHERE organization_id = $1 AND id = ANY($4::uuid[]) AND is_active = TRUE
             ON CONFLICT DO NOTHING RETURNING category_id`,
            [permission.auth.organizationId, id, permission.auth.userId, categoryIds]
          );
          if (linked.rowCount !== categoryIds.length) throw new Error('One or more selected categories are no longer active');
        }
      }
      await client.query(
        `INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id)
         VALUES ($1, $2, 'beneficiary.update', 'beneficiary', $3)`,
        [permission.auth.organizationId, permission.auth.userId, id]
      );
      await client.query('COMMIT');
      return NextResponse.json({ success: true, data: updated.rows[0] }, NO_STORE);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    });
  } catch (error) {
    console.error('[Community beneficiary] PATCH error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not update beneficiary profile' }, { status: 500, ...NO_STORE });
  }
}

export async function DELETE(request, { params }) {
  try {
    const permission = await requirePermission(request, 'beneficiaries.archive');
    if (permission instanceof NextResponse) return permission;
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ success: false, error: 'Beneficiary not found' }, { status: 404, ...NO_STORE });
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const scopeClause = permission.dataScope === 'GLOBAL' ? '' : ' AND (created_by = $4 OR assigned_officer_id = $4)';
      const client = await getPool().connect();
      try {
      await client.query('BEGIN');
      const archived = await client.query(
        `UPDATE public.community_beneficiaries
            SET status = 'archived', archived_at = NOW(), updated_by = $3, updated_at = NOW()
          WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL${scopeClause}
          RETURNING id, beneficiary_number`,
        permission.dataScope === 'GLOBAL'
          ? [permission.auth.organizationId, id, permission.auth.userId]
          : [permission.auth.organizationId, id, permission.auth.userId, permission.auth.userId]
      );
      if (!archived.rows[0]) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Beneficiary not found' }, { status: 404, ...NO_STORE });
      }
      await client.query(
        `INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id)
         VALUES ($1, $2, 'beneficiary.archive', 'beneficiary', $3)`,
        [permission.auth.organizationId, permission.auth.userId, id]
      );
      await client.query('COMMIT');
      return NextResponse.json({ success: true, data: archived.rows[0] }, NO_STORE);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    });
  } catch (error) {
    console.error('[Community beneficiary] DELETE error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not archive beneficiary' }, { status: 500, ...NO_STORE });
  }
}
