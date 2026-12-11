import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

export async function GET(request) {
  let permission = await requirePermission(request, 'community_programmes.create');
  if (permission instanceof NextResponse) permission = await requirePermission(request, 'community_programmes.update');
  if (permission instanceof NextResponse) permission = await requirePermission(request, 'community_projects.create');
  if (permission instanceof NextResponse) permission = await requirePermission(request, 'community_projects.update');
  if (permission instanceof NextResponse) permission = await requirePermission(request, 'community_cases.create');
  if (permission instanceof NextResponse) permission = await requirePermission(request, 'community_cases.update');
  if (permission instanceof NextResponse) return permission;

  return runWithOrganizationContext(permission.auth.organizationId, async () => {
    const result = await query(
      `SELECT id,name,email FROM public.users
        WHERE organization_id=$1 AND COALESCE(is_active,TRUE)=TRUE
        ORDER BY name`,
      [permission.auth.organizationId]
    );
    return NextResponse.json({ success: true, data: result.rows }, noStore);
  });
}
