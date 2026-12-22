import { NextResponse } from 'next/server';
import { query } from '@/lib/db.js';
import { canUser, requirePermission } from '@/lib/permissions.js';
import { fieldsForMemberKind, withoutPersonalDetails, getMemberFields, getMissingRequiredMemberFields, validateMemberFields } from '@/lib/member-config.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const KYC_FIELDS = ['national_id', 'id_type', 'date_of_birth', 'id_photo_url'];
// pg returns DATE columns as local-midnight Date objects: compare calendar dates.
const kycValue = (value) => (value instanceof Date
  ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  : String(value ?? '').trim().slice(0, /^\d{4}-\d{2}-\d{2}T/.test(String(value ?? '')) ? 10 : undefined));

const PRIVATE_NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };

// GET /api/members/[id] — Get member details
export async function GET(request, { params }) {
  try {
    const perm = await requirePermission(request, 'members.member.view');
    if (perm instanceof NextResponse) return perm;
    return await runWithOrganizationContext(perm.auth.organizationId, async () => {

    const { id } = await params;

    const memberResult = await query(
      `SELECT m.*, u.name as user_name, u.email as user_email
       FROM members m
       LEFT JOIN users u ON m.user_id = u.id AND u.organization_id = m.organization_id
       WHERE m.id = $1 AND m.organization_id = $2 AND m.trashed_at IS NULL`,
      [id, perm.auth.organizationId]
    );

    if (memberResult.rows.length === 0) {
      return NextResponse.json({ success: false, error: 'Member not found' }, { status: 404, ...PRIVATE_NO_STORE });
    }

    const member = memberResult.rows[0];
    const hasPrivatePhoto = Boolean(member.photo_public_id);
    for (const key of ['photo_public_id', 'photo_cloudinary_account', 'photo_format', 'photo_uploaded_at']) delete member[key];
    member.photo_url = hasPrivatePhoto ? `/api/members/${id}/photo` : member.photo_url;

    const fields = fieldsForMemberKind(await getMemberFields(perm.auth.organizationId), member.member_kind);
    const missingRequiredFields = getMissingRequiredMemberFields(fields, member);
    const requiredDocuments = await query(`SELECT dc.label FROM member_document_type_configs dc
      WHERE dc.organization_id = $2 AND dc.is_enabled AND dc.is_required AND NOT EXISTS
        (SELECT 1 FROM member_documents md WHERE md.organization_id = $2 AND md.member_id = $1 AND md.document_key = dc.document_key)`,
      [id, perm.auth.organizationId]);
    // Required member documents are a person's papers.
    const missingDocuments = member.member_kind === 'group' ? [] : requiredDocuments.rows.map((row) => row.label);
    return NextResponse.json({
      success: true,
      data: {
        ...member,
        missing_required_fields: missingRequiredFields,
        profile_incomplete: missingRequiredFields.length > 0 || missingDocuments.length > 0,
        missing_required_documents: missingDocuments,
      },
    }, PRIVATE_NO_STORE);
    });
  } catch (error) {
    console.error('[Members] GET detail error:', error.message);
    return NextResponse.json({ success: false, error: error.message }, { status: 500, ...PRIVATE_NO_STORE });
  }
}

// PUT /api/members/[id] — Update member (full extended profile)
export async function PUT(request, { params }) {
  try {
    const perm = await requirePermission(request, 'members.profile.update');
    if (perm instanceof NextResponse) return perm;
    const { auth } = perm;
    return await runWithOrganizationContext(auth.organizationId, async () => {

    const { id } = await params;
    let body = await request.json();

    // Get current data for audit
    const current = await query(`SELECT * FROM members WHERE id = $1 AND organization_id = $2 AND trashed_at IS NULL`, [id, auth.organizationId]);
    if (current.rows.length === 0) {
      return NextResponse.json({ success: false, error: 'Member not found' }, { status: 404 });
    }
    const oldData = current.rows[0];
    const allFields = await getMemberFields(perm.auth.organizationId);
    if (oldData.member_kind === 'group') body = withoutPersonalDetails(allFields, body);
    // Identity (KYC) fields need their own permission when they actually change.
    // Empty values leave the stored value in place (the UPDATE uses COALESCE).
    const kycChanged = KYC_FIELDS.some((field) => {
      const next = body[field];
      if (next === undefined || next === null || next === '') return false;
      return kycValue(next) !== kycValue(oldData[field]);
    });
    if (kycChanged && !await canUser(auth, 'members.kyc.update')) {
      return NextResponse.json({ success: false, error: 'Access denied. Required permission: members.kyc.update' }, { status: 403 });
    }
    const configuredFields = fieldsForMemberKind(allFields, oldData.member_kind);
    const suppliedFields = Object.fromEntries(configuredFields
      .filter((field) => Object.hasOwn(body, field.field_name))
      .filter((field) => !(field.is_required && !body[field.field_name] &&
        !(oldData[field.field_name] ?? oldData.custom_fields?.[field.field_name])))
      .map((field) => [field.field_name, body[field.field_name]]));
    const rawCustomInput = body.custom_fields && typeof body.custom_fields === 'object' && !Array.isArray(body.custom_fields)
      ? body.custom_fields : {};
    const customInput = Object.fromEntries(Object.entries(rawCustomInput).filter(([key, value]) => {
      const field = configuredFields.find((item) => item.field_name === key);
      return !(field?.is_required && !value && !oldData.custom_fields?.[key]);
    }));
    const fieldValidation = validateMemberFields(configuredFields,
      { ...suppliedFields, custom_fields: customInput }, { enforceRequired: false });
    if (fieldValidation.error) return NextResponse.json({ success: false, error: fieldValidation.error }, { status: 400 });
    const customFields = { ...(oldData.custom_fields || {}), ...fieldValidation.customFields };

    const {
      full_name, first_name, last_name, other_name,
      email, phone, national_id, id_type, gender, date_of_birth, address,
      photo_url, id_photo_url,
      occupation, employer, monthly_income,
      emergency_contact_name, emergency_contact_phone,
      next_of_kin_name, next_of_kin_phone, next_of_kin_relationship,
      joined_date, exit_date, exit_reason, suspended_reason, notes,
      status,
    } = body;

    const validStatuses = ['active', 'inactive', 'suspended', 'exited', 'blocked'];
    if (status && !validStatuses.includes(status)) {
      return NextResponse.json({ success: false, error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` }, { status: 400 });
    }

    // Rebuild full_name if first/last changed
    let resolvedFullName = full_name?.trim() || null;
    if (!resolvedFullName && (first_name || last_name)) {
      resolvedFullName = [first_name, other_name, last_name].filter(Boolean).join(' ').trim() || null;
    }

    const result = await query(
      `UPDATE members SET
         full_name = COALESCE($2, full_name),
         first_name = COALESCE($3, first_name),
         last_name = COALESCE($4, last_name),
         other_name = COALESCE($5, other_name),
         email = COALESCE($6, email),
         phone = COALESCE($7, phone),
         national_id = COALESCE($8, national_id),
         id_type = COALESCE($9, id_type),
         gender = COALESCE($10, gender),
         date_of_birth = COALESCE($11, date_of_birth),
         address = COALESCE($12, address),
         photo_url = COALESCE($13, photo_url),
         id_photo_url = COALESCE($14, id_photo_url),
         occupation = COALESCE($15, occupation),
         employer = COALESCE($16, employer),
         monthly_income = COALESCE($17, monthly_income),
         emergency_contact_name = COALESCE($18, emergency_contact_name),
         emergency_contact_phone = COALESCE($19, emergency_contact_phone),
         next_of_kin_name = COALESCE($20, next_of_kin_name),
         next_of_kin_phone = COALESCE($21, next_of_kin_phone),
         next_of_kin_relationship = COALESCE($22, next_of_kin_relationship),
         joined_date = COALESCE($23, joined_date),
         exit_date = COALESCE($24, CASE WHEN $28 = 'exited' THEN CURRENT_DATE ELSE exit_date END),
         exit_reason = COALESCE($25, exit_reason),
         suspended_reason = COALESCE($26, suspended_reason),
         notes = COALESCE($27, notes),
         status = COALESCE($28, status),
         trashed_at = CASE WHEN $28 = 'exited' THEN COALESCE(trashed_at, NOW()) ELSE trashed_at END,
         trashed_by = CASE WHEN $28 = 'exited' THEN COALESCE(trashed_by, $31) ELSE trashed_by END,
         trashed_from_status = CASE WHEN $28 = 'exited' THEN COALESCE(trashed_from_status, status) ELSE trashed_from_status END,
         custom_fields = $29::jsonb,
         updated_at = NOW()
       WHERE id = $1 AND organization_id = $30
       RETURNING *`,
      [
        id, resolvedFullName, first_name || null, last_name || null, other_name || null,
        email || null, phone || null, national_id || null, id_type || null,
        gender || null, date_of_birth || null, address || null,
        photo_url || null, id_photo_url || null,
        occupation || null, employer || null,
        monthly_income !== undefined ? parseFloat(monthly_income) : null,
        emergency_contact_name || null, emergency_contact_phone || null,
        next_of_kin_name || null, next_of_kin_phone || null, next_of_kin_relationship || null,
        joined_date || null, exit_date || null, exit_reason || null, suspended_reason || null,
        notes || null, status || null, JSON.stringify(customFields),
        auth.organizationId,
        auth.userId || null,
      ]
    );

    const member = result.rows[0];
    const hasPrivatePhoto = Boolean(member.photo_public_id);
    for (const key of ['photo_public_id', 'photo_cloudinary_account', 'photo_format', 'photo_uploaded_at']) delete member[key];
    member.photo_url = hasPrivatePhoto ? `/api/members/${id}/photo` : member.photo_url;

    // Audit log
    const changedFields = {};
    const auditFields = ['full_name', 'email', 'phone', 'status', 'national_id', 'gender'];
    auditFields.forEach(f => {
      if (body[f] !== undefined && body[f] !== oldData[f]) changedFields[f] = { from: oldData[f], to: body[f] };
    });
    if (body.custom_fields) {
      for (const [key, value] of Object.entries(body.custom_fields)) {
        if (value !== oldData.custom_fields?.[key]) {
          changedFields[key] = { from: oldData.custom_fields?.[key] ?? null, to: value };
        }
      }
    }
    const action = status && status !== oldData.status ? 'status_changed' : 'updated';
    await query(
      `INSERT INTO member_audit_log (member_id, action, performed_by, old_values, new_values)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, action, auth?.userId || null, JSON.stringify(changedFields), JSON.stringify(body)]
    ).catch(() => {});

    return NextResponse.json({ success: true, data: member });
    });
  } catch (error) {
    console.error('[Members] PUT error:', error.message);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// DELETE /api/members/[id] — Move member to Trash by marking them exited
export async function DELETE(request, { params }) {
  try {
    const perm = await requirePermission(request, 'members.member.trash');
    if (perm instanceof NextResponse) return perm;
    const { auth } = perm;
    return await runWithOrganizationContext(auth.organizationId, async () => {

    const { id } = await params;

    const result = await query(
      `UPDATE members SET status = 'exited', exit_date = COALESCE(exit_date, CURRENT_DATE),
          trashed_at = COALESCE(trashed_at, NOW()), trashed_by = COALESCE(trashed_by, $3),
          trashed_from_status = COALESCE(trashed_from_status, status), updated_at = NOW()
        WHERE id = $1 AND organization_id = $2
        RETURNING id, full_name, status`,
      [id, auth.organizationId, auth.userId]
    );

    if (result.rows.length === 0) {
      return NextResponse.json({ success: false, error: 'Member not found' }, { status: 404 });
    }

    await query(
      `INSERT INTO member_audit_log (member_id, action, performed_by, new_values)
       VALUES ($1, 'status_changed', $2, $3)`,
      [id, auth?.userId || null, JSON.stringify({ status: 'exited' })]
    ).catch(() => {});

    return NextResponse.json({ success: true, data: result.rows[0] });
    });
  } catch (error) {
    console.error('[Members] DELETE error:', error.message);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
