import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function PATCH(request, { params }) {
  try {
    const permission = await requirePermission(request, 'community_settings.manage');
    if (permission instanceof NextResponse) return permission;
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ success: false, error: 'Category not found' }, { status: 404, ...NO_STORE });
    const body = await request.json();
    const name = body.name === undefined ? null : String(body.name).trim();
    if (body.name !== undefined && (!name || name.length > 120)) {
      return NextResponse.json({ success: false, error: 'Category name is required and must be under 120 characters' }, { status: 400 });
    }
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const result = await query(
        `UPDATE public.community_beneficiary_categories SET
           name = CASE WHEN $3::boolean THEN $4 ELSE name END,
           description = CASE WHEN $5::boolean THEN $6 ELSE description END,
           is_active = CASE WHEN $7::boolean THEN $8 ELSE is_active END,
           updated_at = NOW()
         WHERE organization_id = $1 AND id = $2
         RETURNING id, name, description, is_active`,
        [permission.auth.organizationId, id, body.name !== undefined, name,
          body.description !== undefined, body.description === undefined ? null : (String(body.description).trim() || null),
          body.is_active !== undefined, Boolean(body.is_active)]
      );
      if (!result.rows[0]) return NextResponse.json({ success: false, error: 'Category not found' }, { status: 404, ...NO_STORE });
      return NextResponse.json({ success: true, data: result.rows[0] }, NO_STORE);
    });
  } catch (error) {
    console.error('[Community beneficiary category] PATCH error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not update category' }, { status: 500, ...NO_STORE });
  }
}

export async function DELETE(request, { params }) {
  try {
    const permission = await requirePermission(request, 'community_settings.manage');
    if (permission instanceof NextResponse) return permission;
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ success: false, error: 'Category not found' }, { status: 404, ...NO_STORE });
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const result = await query(
        `UPDATE public.community_beneficiary_categories SET is_active = FALSE, updated_at = NOW()
          WHERE organization_id = $1 AND id = $2 AND is_active = TRUE
          RETURNING id, name`,
        [permission.auth.organizationId, id]
      );
      if (!result.rows[0]) return NextResponse.json({ success: false, error: 'Category not found' }, { status: 404, ...NO_STORE });
      return NextResponse.json({ success: true, data: result.rows[0] }, NO_STORE);
    });
  } catch (error) {
    console.error('[Community beneficiary category] DELETE error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not deactivate category' }, { status: 500, ...NO_STORE });
  }
}
