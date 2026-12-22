import { NextResponse } from 'next/server';
import { queryPlatform } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';
import { platformAudit } from '@/lib/platform/auth.js';
import { requirePlatformAdmin } from '@/lib/platform/guard.js';
import { UUID, parsePlatformMoneyRequest } from '@/lib/platform/money-request.js';
import { movePlatformMoney, platformPaymentStatus } from '@/lib/platform/organization-money.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

/**
 * GET                                       accounts of every organization + latest platform entries
 * GET ?organization_id=&payment_id=         refresh one MarzPay payment started here
 */
export async function GET(request) {
  const auth = await requirePlatformAdmin(request);
  if (auth.response) return auth.response;
  const { searchParams } = new URL(request.url);
  const paymentId = searchParams.get('payment_id');
  try {
    if (paymentId) {
      const organizationId = searchParams.get('organization_id');
      if (!UUID.test(paymentId) || !UUID.test(String(organizationId || ''))) {
        return NextResponse.json({ success: false, error: 'Payment not found' }, { status: 404, ...noStore });
      }
      const payment = await runWithOrganizationContext(organizationId, () => platformPaymentStatus(paymentId));
      return payment
        ? NextResponse.json({ success: true, data: payment }, noStore)
        : NextResponse.json({ success: false, error: 'Payment not found' }, { status: 404, ...noStore });
    }
    const [accounts, recent] = await Promise.all([
      queryPlatform(
        `SELECT a.id, a.name, a.type, a.currency, a.organization_id, o.name AS organization_name,
                (SELECT COALESCE(SUM(l.amount), 0) FROM public.ledger l
                  WHERE l.organization_id = a.organization_id AND l.account_id = a.id) AS balance,
                (SELECT COALESCE(SUM(p.amount_minor + COALESCE((p.fee_calculation->>'marzpay_payout_fee_minor')::numeric, 0)), 0)
                   FROM public.payment_intents p
                  WHERE p.organization_id = a.organization_id AND p.settlement_account_id = a.id
                    AND p.direction = 'disbursement' AND p.status IN ('created', 'processing', 'review')) AS reserved,
                EXISTS (SELECT 1 FROM public.sacco_configurations c
                         WHERE c.organization_id = a.organization_id
                           AND c.config_key = 'payments.marzpay.settlement_account_id'
                           AND c.config_value #>> '{}' = a.id::text) AS is_marzpay
           FROM public.accounts a
           JOIN public.organizations o ON o.id = a.organization_id
          WHERE a.is_active IS TRUE AND a.status = 'active'
          ORDER BY o.name, is_marzpay DESC, a.name`
      ),
      queryPlatform(
        `SELECT t.id, t.receipt_number, t.transaction_type, t.description, t.created_at, o.name AS organization_name,
                a.name AS account_name, l.currency, ABS(l.amount) AS amount,
                t.metadata->>'payment_method' AS method, t.metadata->>'platform_recorded_by' AS recorded_by
           FROM public.transactions t
           JOIN public.organizations o ON o.id = t.organization_id
           JOIN public.ledger l ON l.organization_id = t.organization_id AND l.source_id = t.id
           JOIN public.accounts a ON a.id = l.account_id AND a.organization_id = t.organization_id
          WHERE t.metadata->>'platform_recorded_by' IS NOT NULL
          ORDER BY t.created_at DESC LIMIT 25`
      ),
    ]);
    return NextResponse.json({
      success: true,
      canWrite: auth.user.role === 'super_admin',
      accounts: accounts.rows.map((row) => ({ ...row, balance: Number(row.balance), available: Number(row.balance) - Number(row.reserved) })),
      recent: recent.rows,
    }, noStore);
  } catch (error) {
    console.error('[Platform money] GET failed:', error);
    return NextResponse.json({ success: false, error: 'Could not load accounts' }, { status: 500, ...noStore });
  }
}

/** Deposit into or withdraw from an organization's account. Platform super admins only. */
export async function POST(request) {
  const auth = await requirePlatformAdmin(request, { write: true });
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => null);
  const parsed = parsePlatformMoneyRequest(body, request.headers.get('Idempotency-Key'));
  if (parsed.error) return NextResponse.json({ success: false, error: parsed.error }, { status: 400, ...noStore });
  const req = parsed.value;
  const details = {
    organization_id: req.organizationId, account_id: req.accountId, amount: req.amount, method: req.method,
    reason: req.reason, person: req.person, phone_ending: req.phone ? req.phone.slice(-3) : null, idempotency_key: req.idempotencyKey,
  };
  try {
    // Recorded before any money moves: if this fails, nothing is sent.
    await platformAudit(auth.user.id, `platform_${req.action}_requested`, 'organization_account', req.accountId, details, request);
    const result = await runWithOrganizationContext(req.organizationId, () => movePlatformMoney(req, auth.user));
    await platformAudit(auth.user.id, `platform_${req.action}_${result.body.success ? 'accepted' : 'refused'}`, 'organization_account', req.accountId, {
      idempotency_key: req.idempotencyKey, duplicate: result.body.duplicate || false,
      payment_id: result.body.data?.id || result.body.id || null, transaction_id: result.body.data?.transaction_id || null,
      status: result.body.data?.status || null, error: result.body.error || null,
    }, request).catch((error) => console.error('[Platform money] Outcome audit failed:', error.message));
    return NextResponse.json(result.body, { status: result.status, ...noStore });
  } catch (error) {
    console.error('[Platform money] POST failed:', error);
    return NextResponse.json({
      success: false,
      error: 'The outcome is not known. Check the account and the latest entries before trying again; retrying this same form is safe.',
    }, { status: 500, ...noStore });
  }
}
