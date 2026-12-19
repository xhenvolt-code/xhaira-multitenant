/**
import { canUser } from '@/lib/permissions.js';
 * POST /api/savings/deposit   — deposit into a member account (no rule restrictions)
 * POST /api/savings/withdraw  — withdraw from a member account (rule-validated)
 * GET  /api/savings           — list member accounts with balances + behaviors
 */

import { NextResponse }         from 'next/server';
import { requirePermission }    from '@/lib/permissions.js';
import { query }                from '@/lib/db.js';
import { savingsDeposit, savingsWithdraw } from '@/lib/savings-engine.js';
import { getAccountBehavior }   from '@/lib/account-rules-engine.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

// ── GET — Member accounts summary ────────────────────────────────────────────
export async function GET(request) {
  try {
    const perm = await requirePermission(request, 'finance.view');
    if (perm instanceof NextResponse) return perm;
    return await runWithOrganizationContext(perm.auth.organizationId, async () => {

    const { searchParams } = new URL(request.url);
    const memberId = searchParams.get('member_id') || '';
    const page     = Math.max(1, parseInt(searchParams.get('page') || '1'));
    const limit    = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '50')));
    const offset   = (page - 1) * limit;

    let where  = `WHERE vb.status = 'active' AND vb.currency = 'UGX'
                  AND m.organization_id = $1 AND ma.organization_id = $1 AND m.trashed_at IS NULL`;
    const args = [perm.auth.organizationId];

    if (memberId) {
      args.push(memberId);
      where += ` AND vb.member_id = $${args.length}`;
    }

    args.push(limit, offset);

    const [dataResult, countResult] = await Promise.all([
      query(
        `SELECT vb.*, m.full_name, m.membership_number,
                at.name AS account_type_name, at.code AS account_type_code,
                at.allows_withdrawal, at.minimum_balance
         FROM v_member_account_balances vb
         JOIN members m ON m.id = vb.member_id
         JOIN member_accounts ma ON ma.id = vb.member_account_id AND ma.member_id = m.id
         JOIN account_types at ON at.id = ma.account_type_id AND at.organization_id = ma.organization_id
         ${where}
         ORDER BY vb.balance DESC
         LIMIT $${args.length - 1} OFFSET $${args.length}`,
        args
      ),
      query(
        `SELECT COUNT(*) AS total
         FROM v_member_account_balances vb
        JOIN member_accounts ma ON ma.id = vb.member_account_id AND ma.member_id = vb.member_id
        JOIN members m ON m.id = ma.member_id
        ${where}`,
        args.slice(0, -2)
      ),
    ]);

    const total = parseInt(countResult.rows[0]?.total ?? 0);
    return NextResponse.json({
      success: true,
      data:    dataResult.rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
    });
  } catch (error) {
    console.error('[Savings] GET error:', error.message);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// ── POST — Deposit or withdraw ────────────────────────────────────────────────
export async function POST(request) {
  try {
    const perm = await requirePermission(request, 'finance.manage');
    if (perm instanceof NextResponse) return perm;
    return await runWithOrganizationContext(perm.auth.organizationId, async () => {

    const body = await request.json();
    const { action, member_account_id, amount, description, reference, force, paid_by, withdrawn_to, reason } = body;
    const paymentMethod = body.payment_method || 'cash';
    if (!['cash', 'card', 'bank_transfer', 'check'].includes(paymentMethod)) {
      return NextResponse.json({ success: false, error: 'payment_method must be cash, card, bank_transfer, or check' }, { status: 400 });
    }

    if (!action || !['deposit', 'withdraw'].includes(action)) {
      return NextResponse.json(
        { success: false, error: 'action must be "deposit" or "withdraw"' },
        { status: 400 }
      );
    }
    if (!member_account_id || !amount) {
      return NextResponse.json(
        { success: false, error: 'member_account_id and amount are required' },
        { status: 400 }
      );
    }
    const memberAccount = await query(
      `SELECT 1 FROM member_accounts ma JOIN members m ON m.id = ma.member_id AND m.organization_id = ma.organization_id
        WHERE ma.id = $1 AND ma.organization_id = $2 AND m.trashed_at IS NULL`,
      [member_account_id, perm.auth.organizationId]
    );
    if (!memberAccount.rows[0]) return NextResponse.json({ success: false, error: 'Member account not found' }, { status: 404 });
    if (typeof reason !== 'string' || !reason.trim()) {
      return NextResponse.json({ success: false, error: 'A transaction reason is required' }, { status: 400 });
    }
    if (action === 'withdraw' && (typeof withdrawn_to !== 'string' || !withdrawn_to.trim())) {
      return NextResponse.json({ success: false, error: 'Receiver name is required for a withdrawal' }, { status: 400 });
    }
    if (action === 'deposit' && paid_by != null && typeof paid_by !== 'string') {
      return NextResponse.json({ success: false, error: 'Deposited by must be text when provided' }, { status: 400 });
    }
    if (parseFloat(amount) <= 0) {
      return NextResponse.json(
        { success: false, error: 'amount must be positive' },
        { status: 400 }
      );
    }

    const amountValue = parseFloat(amount);
    let result;

    if (action === 'deposit') {
      result = await savingsDeposit({
        memberAccountId: member_account_id,
        amount:          amountValue,
        description,
        reason: reason.trim().slice(0, 1000),
        paidBy: typeof paid_by === 'string' ? paid_by.trim().slice(0, 255) || null : null,
        reference,
        userId:          perm.auth.userId,
        paymentMethod,
      });
    } else {
      // Superadmin can force-bypass rules; others cannot
      const isSuperAdmin = force === true && await canUser(perm.auth, 'finance.savings.force_withdraw');
      result = await savingsWithdraw({
        memberAccountId: member_account_id,
        amount:          amountValue,
        description,
        reason: reason.trim().slice(0, 1000),
        withdrawnTo: withdrawn_to.trim().slice(0, 255),
        reference,
        userId:          perm.auth.userId,
        force:           isSuperAdmin && force === true,
        paymentMethod,
      });
    }

    // Return updated behavior alongside the result
    const behavior = await getAccountBehavior(member_account_id).catch(() => null);

    return NextResponse.json({
      success:     true,
      action,
      transaction: result.transaction,
      entries:     result.entries,
      balance:     result.balance,
      behavior,
    });
    });
  } catch (error) {
    if (error.code === 'RULE_VIOLATION') {
      return NextResponse.json({ success: false, error: error.message, code: 'RULE_VIOLATION' }, { status: 422 });
    }
    console.error('[Savings] POST error:', error.message);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
