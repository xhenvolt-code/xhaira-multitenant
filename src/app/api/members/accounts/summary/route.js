import { NextResponse } from 'next/server';
import { query } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

export async function GET(request) {
  try {
    const financePermission = await requirePermission(request, 'finance.view');
    const permission = financePermission instanceof NextResponse
      ? await requirePermission(request, 'members.accounts.view')
      : financePermission;
    if (permission instanceof NextResponse) return permission;

    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const result = await query(
        `SELECT m.id AS member_id, m.full_name, m.membership_number,
                CASE WHEN m.photo_public_id IS NOT NULL THEN '/api/members/' || m.id || '/photo' ELSE m.photo_url END AS photo_url,
                COUNT(ma.id)::INTEGER AS account_count,
                COALESCE(SUM(CASE WHEN vb.status = 'active' THEN vb.balance ELSE 0 END), 0) AS total_balance
           FROM public.members m
           JOIN public.member_accounts ma
             ON ma.organization_id = m.organization_id AND ma.member_id = m.id
           LEFT JOIN LATERAL (
             SELECT balance, status
               FROM public.v_member_account_balances
              WHERE member_id = m.id AND member_account_id = ma.id
              LIMIT 1
           ) vb ON TRUE
          WHERE m.organization_id = $1 AND m.trashed_at IS NULL
          GROUP BY m.id, m.full_name, m.membership_number, m.photo_public_id, m.photo_url
          ORDER BY lower(m.full_name), m.id
          LIMIT 100`,
        [permission.auth.organizationId]
      );
      return NextResponse.json({ success: true, data: result.rows }, noStore);
    });
  } catch (error) {
    console.error('[Member account summary] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load member account owners' }, { status: 500, ...noStore });
  }
}
