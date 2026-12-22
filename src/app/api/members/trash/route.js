import { NextResponse } from 'next/server';
import { query } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';
import { MEMBER_MONEY_HISTORY_SQL, describeMoneyHistory } from '@/lib/member-purge.js';

export async function GET(request) {
  try {
    const permission = await requirePermission(request, 'members.trash.view');
    if (permission instanceof NextResponse) return permission;
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const result = await query(
        `SELECT m.id, m.full_name, m.membership_number, m.phone, m.email, m.member_kind,
                m.status, m.exit_date, m.trashed_at, m.trashed_from_status,
                (SELECT COUNT(*)::int FROM member_accounts ma
                  WHERE ma.organization_id = m.organization_id AND ma.member_id = m.id) AS account_count
           FROM members m
          WHERE m.organization_id = $1 AND m.trashed_at IS NOT NULL
          ORDER BY m.trashed_at DESC`,
        [permission.auth.organizationId]
      );
      const history = result.rows.length
        ? await query(MEMBER_MONEY_HISTORY_SQL, [permission.auth.organizationId, result.rows.map((row) => row.id)])
        : { rows: [] };
      const historyById = new Map(history.rows.map((row) => [row.id, describeMoneyHistory(row)]));
      const members = result.rows.map((row) => ({ ...row, money_history: historyById.get(row.id) || null }));
      return NextResponse.json({ success: true, data: members }, { headers: { 'Cache-Control': 'private, no-store' } });
    });
  } catch (error) {
    console.error('[Members Trash] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load member trash.' }, { status: 500 });
  }
}
