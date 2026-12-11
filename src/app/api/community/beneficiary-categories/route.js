import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };
const DEFAULT_CATEGORIES = [
  'Children', 'Orphans', 'Vulnerable children', 'Needy individuals', 'Elderly people',
  'Widows', 'Single parents', 'People with disabilities', 'Unemployed youth',
  'Vulnerable women', 'Vulnerable households', 'Farmers', 'Refugees or displaced persons', 'Other',
];

export async function GET(request) {
  try {
    let permission = await requirePermission(request, 'beneficiaries.view');
    if (permission instanceof NextResponse && permission.status === 403) {
      permission = await requirePermission(request, 'community_settings.manage');
    }
    if (permission instanceof NextResponse && permission.status === 403) {
      permission = await requirePermission(request, 'community_programmes.view');
    }
    if (permission instanceof NextResponse) return permission;
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      await query(
        `INSERT INTO public.community_beneficiary_categories (organization_id, name)
         SELECT $1, category_name FROM unnest($2::text[]) category_name
         ON CONFLICT (organization_id, name) DO NOTHING`,
        [permission.auth.organizationId, DEFAULT_CATEGORIES]
      );
      const result = await query(
        `SELECT id, name, description, is_active, created_at
           FROM public.community_beneficiary_categories
          WHERE organization_id = $1 ORDER BY is_active DESC, name`,
        [permission.auth.organizationId]
      );
      return NextResponse.json({ success: true, data: result.rows }, NO_STORE);
    });
  } catch (error) {
    console.error('[Community beneficiary categories] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load beneficiary categories' }, { status: 500, ...NO_STORE });
  }
}

export async function POST(request) {
  try {
    const permission = await requirePermission(request, 'community_settings.manage');
    if (permission instanceof NextResponse) return permission;
    const body = await request.json();
    const name = String(body.name || '').trim();
    const description = String(body.description || '').trim() || null;
    if (!name || name.length > 120) {
      return NextResponse.json({ success: false, error: 'Category name is required and must be under 120 characters' }, { status: 400 });
    }
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const result = await query(
        `INSERT INTO public.community_beneficiary_categories (organization_id, name, description, created_by)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (organization_id, name) DO UPDATE
           SET is_active = TRUE, description = COALESCE(EXCLUDED.description, community_beneficiary_categories.description), updated_at = NOW()
         RETURNING id, name, description, is_active`,
        [permission.auth.organizationId, name, description, permission.auth.userId]
      );
      return NextResponse.json({ success: true, data: result.rows[0] }, { status: 201, ...NO_STORE });
    });
  } catch (error) {
    console.error('[Community beneficiary categories] POST error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not save beneficiary category' }, { status: 500, ...NO_STORE });
  }
}
