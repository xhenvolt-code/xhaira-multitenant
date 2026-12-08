import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';
import { requirePermission as requireSensitivePermission } from '@/lib/permissions.js';

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };
const ALLOWED_STATUSES = new Set([
  'draft', 'pending_verification', 'active', 'under_assessment', 'receiving_support',
  'temporarily_inactive', 'referred', 'exited', 'deceased', 'archived',
]);
const DEFAULT_CATEGORIES = [
  'Children', 'Orphans', 'Vulnerable children', 'Needy individuals', 'Elderly people',
  'Widows', 'Single parents', 'People with disabilities', 'Unemployed youth',
  'Vulnerable women', 'Vulnerable households', 'Farmers', 'Refugees or displaced persons', 'Other',
];
const isValidIsoDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

async function ensureDefaultCategories(organizationId) {
  await query(
    `INSERT INTO public.community_beneficiary_categories (organization_id, name)
     SELECT $1, category_name FROM unnest($2::text[]) category_name
     ON CONFLICT (organization_id, name) DO NOTHING`,
    [organizationId, DEFAULT_CATEGORIES]
  );
}

export async function GET(request) {
  try {
    const permission = await requirePermission(request, 'beneficiaries.view');
    if (permission instanceof NextResponse) return permission;
    const { auth } = permission;
    return await runWithOrganizationContext(auth.organizationId, async () => {
      await ensureDefaultCategories(auth.organizationId);
      const { searchParams } = new URL(request.url);
      const search = (searchParams.get('search') || '').trim().slice(0, 120);
      const status = (searchParams.get('status') || '').trim();
      const categoryId = (searchParams.get('categoryId') || '').trim();
      if (categoryId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(categoryId)) {
        return NextResponse.json({ success: false, error: 'Invalid beneficiary category' }, { status: 400, ...NO_STORE });
      }
      const page = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(searchParams.get('limit') || '25', 10) || 25));
      const params = [auth.organizationId];
      let where = 'b.organization_id = $1 AND b.archived_at IS NULL';
      if (permission.dataScope !== 'GLOBAL') {
        params.push(auth.userId);
        where += ` AND (b.created_by = $${params.length} OR b.assigned_officer_id = $${params.length})`;
      }
      if (search) {
        params.push(`%${search}%`);
        where += ` AND (b.beneficiary_number ILIKE $${params.length}
          OR b.first_name ILIKE $${params.length} OR b.middle_name ILIKE $${params.length}
          OR b.last_name ILIKE $${params.length} OR b.preferred_name ILIKE $${params.length}
          OR b.phone ILIKE $${params.length} OR b.village ILIKE $${params.length}
          OR b.district ILIKE $${params.length})`;
      }
      if (status && ALLOWED_STATUSES.has(status)) {
        params.push(status);
        where += ` AND b.status = $${params.length}`;
      }
      if (categoryId) {
        params.push(categoryId);
        where += ` AND EXISTS (SELECT 1 FROM public.community_beneficiary_category_links cbl
          WHERE cbl.organization_id = b.organization_id AND cbl.beneficiary_id = b.id AND cbl.category_id = $${params.length})`;
      }
      const count = await query(
        `SELECT COUNT(*)::integer AS total FROM public.community_beneficiaries b WHERE ${where}`,
        params
      );
      const sensitive = await requireSensitivePermission(request, 'beneficiaries.sensitive_view');
      const media = await requireSensitivePermission(request, 'beneficiaries.media_manage');
      const canViewPhoto = !(sensitive instanceof NextResponse) || !(media instanceof NextResponse);
      const rows = await query(
        `SELECT b.id, b.beneficiary_number, b.first_name, b.middle_name, b.last_name,
                b.preferred_name, b.date_of_birth, b.estimated_age, b.gender, b.phone,
                b.district, b.sub_county, b.parish, b.village, b.status, b.registration_date,
                b.education_status, b.school_name, b.school_class,
                CASE WHEN b.photo_public_id IS NOT NULL THEN TRUE ELSE FALSE END AS has_photo,
                b.created_at,
                COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name)
                            FROM public.community_beneficiary_category_links cbl
                            JOIN public.community_beneficiary_categories c
                              ON c.organization_id = cbl.organization_id AND c.id = cbl.category_id
                           WHERE cbl.organization_id = b.organization_id AND cbl.beneficiary_id = b.id), '[]'::jsonb) AS categories
           FROM public.community_beneficiaries b
          WHERE ${where}
          ORDER BY b.created_at DESC, b.id
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, (page - 1) * limit]
      );
      const categories = await query(
        `SELECT id, name, description FROM public.community_beneficiary_categories
          WHERE organization_id = $1 AND is_active = TRUE ORDER BY name`,
        [auth.organizationId]
      );
      rows.rows.forEach((row) => {
        row.photo_url = canViewPhoto && row.has_photo ? `/api/community/beneficiaries/${row.id}/photo` : null;
        delete row.has_photo;
      });
      const statusScope = permission.dataScope === 'GLOBAL' ? '' : ' AND (created_by = $2 OR assigned_officer_id = $2)';
      const statusCounts = await query(
        `SELECT status, COUNT(*)::integer AS count
           FROM public.community_beneficiaries
          WHERE organization_id = $1 AND archived_at IS NULL${statusScope}
          GROUP BY status`,
        permission.dataScope === 'GLOBAL' ? [auth.organizationId] : [auth.organizationId, auth.userId]
      );
      return NextResponse.json({
        success: true,
        data: rows.rows,
        categories: categories.rows,
        statusCounts: Object.fromEntries(statusCounts.rows.map((row) => [row.status, row.count])),
        pagination: { page, limit, total: count.rows[0]?.total || 0, totalPages: Math.ceil(Number(count.rows[0]?.total || 0) / limit) },
      }, NO_STORE);
    });
  } catch (error) {
    console.error('[Community beneficiaries] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load beneficiaries' }, { status: 500, ...NO_STORE });
  }
}

export async function POST(request) {
  try {
    const permission = await requirePermission(request, 'beneficiaries.create');
    if (permission instanceof NextResponse) return permission;
    const { auth } = permission;
    const body = await request.json();
    const firstName = String(body.first_name || '').trim();
    const middleName = String(body.middle_name || '').trim() || null;
    const lastName = String(body.last_name || '').trim() || null;
    const phone = String(body.phone || '').trim() || null;
    const dateOfBirth = String(body.date_of_birth || '').trim() || null;
    const estimatedAge = body.estimated_age === '' || body.estimated_age == null ? null : Number(body.estimated_age);
    const educationStatus = String(body.education_status || 'unknown');
    const schoolName = String(body.school_name || '').trim() || null;
    const schoolClass = String(body.school_class || '').trim() || null;
    const status = String(body.status || 'active');
    const categories = Array.isArray(body.category_ids) ? [...new Set(body.category_ids.map(String))].slice(0, 20) : [];
    const customFields = body.custom_fields && typeof body.custom_fields === 'object' && !Array.isArray(body.custom_fields)
      ? body.custom_fields : {};

    if (!firstName) return NextResponse.json({ success: false, error: 'First name is required' }, { status: 400 });
    if (phone && !/\d/.test(phone)) return NextResponse.json({ success: false, error: 'Phone number must include at least one digit' }, { status: 400 });
    if (!ALLOWED_STATUSES.has(status) || status === 'archived') {
      return NextResponse.json({ success: false, error: 'Choose a valid registration status' }, { status: 400 });
    }
    const registrationDate = String(body.registration_date || '').trim();
    if (dateOfBirth && (!isValidIsoDate(dateOfBirth) || dateOfBirth > new Date().toISOString().slice(0, 10))) {
      return NextResponse.json({ success: false, error: 'Date of birth must be a valid date that is not in the future' }, { status: 400 });
    }
    if (registrationDate && (!isValidIsoDate(registrationDate) || registrationDate > new Date().toISOString().slice(0, 10))) {
      return NextResponse.json({ success: false, error: 'Registration date must be a valid date that is not in the future' }, { status: 400 });
    }
    if (dateOfBirth && estimatedAge !== null) return NextResponse.json({ success: false, error: 'Enter either a date of birth or an estimated age, not both' }, { status: 400 });
    if (estimatedAge !== null && (!Number.isInteger(estimatedAge) || estimatedAge < 0 || estimatedAge > 130)) {
      return NextResponse.json({ success: false, error: 'Estimated age must be between 0 and 130' }, { status: 400 });
    }
    if (!['enrolled', 'not_enrolled', 'unknown', 'not_applicable'].includes(educationStatus)) {
      return NextResponse.json({ success: false, error: 'Choose an education status' }, { status: 400 });
    }
    if (educationStatus === 'enrolled' && !schoolName) {
      return NextResponse.json({ success: false, error: 'School name is required when the beneficiary is enrolled' }, { status: 400 });
    }
    if (JSON.stringify(customFields).length > 20000) return NextResponse.json({ success: false, error: 'Additional details are too large' }, { status: 400 });

    if (String(body.notes || '').trim()) {
      const sensitivePermission = await requirePermission(request, 'beneficiaries.sensitive_view');
      if (sensitivePermission instanceof NextResponse) {
        return NextResponse.json({ success: false, error: 'You need restricted beneficiary access to add profile notes' }, { status: 403, ...NO_STORE });
      }
    }
    if (Object.keys(customFields).length) {
      const sensitivePermission = await requirePermission(request, 'beneficiaries.sensitive_view');
      if (sensitivePermission instanceof NextResponse) {
        return NextResponse.json({ success: false, error: 'You need restricted beneficiary access to save additional profile fields' }, { status: 403, ...NO_STORE });
      }
    }

    return await runWithOrganizationContext(auth.organizationId, async () => {
      if (categories.length) {
        const validCategories = await query(
          `SELECT COUNT(*)::integer AS count FROM public.community_beneficiary_categories
            WHERE organization_id = $1 AND id = ANY($2::uuid[]) AND is_active = TRUE`,
          [auth.organizationId, categories]
        );
        if (validCategories.rows[0]?.count !== categories.length) {
          return NextResponse.json({ success: false, error: 'One or more beneficiary categories are unavailable' }, { status: 400 });
        }
      }

      if (!body.confirm_possible_duplicate) {
        const duplicateScope = permission.dataScope === 'GLOBAL' ? '' : ' AND (created_by = $5 OR assigned_officer_id = $5)';
        const duplicates = await query(
          `SELECT id, beneficiary_number, first_name, middle_name, last_name, village
             FROM public.community_beneficiaries
            WHERE organization_id = $1 AND archived_at IS NULL AND (
              (lower(first_name) = lower($2) AND lower(COALESCE(last_name, '')) = lower(COALESCE($3, '')))
              OR ($4::text IS NOT NULL AND regexp_replace(phone, '[^0-9]', '', 'g') = regexp_replace($4, '[^0-9]', '', 'g'))
            )${duplicateScope} ORDER BY created_at DESC LIMIT 5`,
          permission.dataScope === 'GLOBAL'
            ? [auth.organizationId, firstName, lastName, phone]
            : [auth.organizationId, firstName, lastName, phone, auth.userId]
        );
        if (duplicates.rows.length) {
          return NextResponse.json({ success: false, possibleDuplicates: duplicates.rows, error: 'Possible matching beneficiary records found. Review them before continuing.' }, { status: 409, ...NO_STORE });
        }
      }

      const id = randomUUID();
      const beneficiaryNumber = `BEN-${randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
      const client = await getPool().connect();
      try {
      await client.query('BEGIN');
      const created = await client.query(
        `INSERT INTO public.community_beneficiaries
          (id, organization_id, beneficiary_number, first_name, middle_name, last_name, preferred_name,
           date_of_birth, estimated_age, gender, phone, alternative_phone, email, guardian_name,
           guardian_relationship, guardian_phone, country, district, sub_county, parish, village,
           location_description, education_status, school_name, school_class, photo_url, status,
           registration_date, notes, custom_fields, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9, $10, $11, $12, $13, $14, $15, $16,
                 $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, COALESCE($27::date, CURRENT_DATE), $28, $29::jsonb, $30, $30)
           RETURNING id, beneficiary_number, first_name, middle_name, last_name, status, education_status,
                   school_name, school_class, registration_date, created_at`,
        [id, auth.organizationId, beneficiaryNumber, firstName, middleName, lastName,
          String(body.preferred_name || '').trim() || null, dateOfBirth, estimatedAge,
          String(body.gender || '').trim() || null, phone, String(body.alternative_phone || '').trim() || null,
          String(body.email || '').trim() || null, String(body.guardian_name || '').trim() || null,
          String(body.guardian_relationship || '').trim() || null, String(body.guardian_phone || '').trim() || null,
          String(body.country || '').trim() || null, String(body.district || '').trim() || null,
          String(body.sub_county || '').trim() || null, String(body.parish || '').trim() || null,
          String(body.village || '').trim() || null, String(body.location_description || '').trim() || null,
          educationStatus, educationStatus === 'enrolled' ? schoolName : null,
          educationStatus === 'enrolled' ? schoolClass : null, null, status,
          registrationDate || null, String(body.notes || '').trim() || null,
          JSON.stringify(customFields), auth.userId]
      );
      if (categories.length) {
        await client.query(
          `INSERT INTO public.community_beneficiary_category_links (organization_id, beneficiary_id, category_id, created_by)
           SELECT $1, $2, id, $3 FROM public.community_beneficiary_categories
            WHERE organization_id = $1 AND id = ANY($4::uuid[])
           ON CONFLICT DO NOTHING`,
          [auth.organizationId, id, auth.userId, categories]
        );
      }
      await client.query(
        `INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id)
         VALUES ($1, $2, 'beneficiary.register', 'beneficiary', $3)`,
        [auth.organizationId, auth.userId, id]
      );
      await client.query('COMMIT');
      return NextResponse.json({ success: true, data: created.rows[0] }, { status: 201, ...NO_STORE });
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    });
  } catch (error) {
    console.error('[Community beneficiaries] POST error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not register beneficiary' }, { status: 500, ...NO_STORE });
  }
}
