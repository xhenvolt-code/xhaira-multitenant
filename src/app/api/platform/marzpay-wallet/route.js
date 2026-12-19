import { NextResponse } from 'next/server';
import { queryPlatform } from '@/lib/db.js';
import { requirePlatformAdmin } from '@/lib/platform/guard.js';
import { getMarzpayWalletBalance, getMarzpayWalletHistory, isMarzpayConfigured } from '@/lib/payments/marzpay.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Platform MarzPay wallet: the real balance MarzPay holds (one wallet behind
 * every organization) next to what each organization's books in Xhaira say.
 * Read-only. Platform administrators only; never exposed to organizations.
 */
export async function GET(request) {
  const auth = await requirePlatformAdmin(request);
  if (auth.response) return auth.response;
  const { searchParams } = new URL(request.url);
  const page = Number(searchParams.get('page')) || 1;
  const operation = searchParams.get('operation');
  const startDate = searchParams.get('from');
  const endDate = searchParams.get('to');

  try {
    const [balance, history, books] = await Promise.all([
      isMarzpayConfigured() ? getMarzpayWalletBalance() : Promise.resolve({ ok: false, error: 'MarzPay is not configured on this server' }),
      isMarzpayConfigured() ? getMarzpayWalletHistory({ page, perPage: 50, operation, startDate, endDate }) : Promise.resolve({ ok: false, error: 'MarzPay is not configured on this server' }),
      queryPlatform(
        `WITH settlement AS (
           SELECT c.organization_id, a.id AS account_id, a.name AS account_name
             FROM public.sacco_configurations c
             JOIN public.accounts a ON a.id::text = c.config_value #>> '{}' AND a.organization_id = c.organization_id
            WHERE c.config_key = 'payments.marzpay.settlement_account_id'
         ),
         intents AS (
           SELECT organization_id,
                  COUNT(*) FILTER (WHERE direction = 'collection' AND status = 'settled') AS collections_settled,
                  COALESCE(SUM(amount_minor) FILTER (WHERE direction = 'collection' AND status = 'settled'), 0) AS collections_amount,
                  COALESCE(SUM(provider_fee_minor) FILTER (WHERE direction = 'collection' AND status = 'settled'), 0) AS collection_fees,
                  COUNT(*) FILTER (WHERE direction = 'disbursement' AND status = 'settled') AS payouts_settled,
                  COALESCE(SUM(amount_minor) FILTER (WHERE direction = 'disbursement' AND status = 'settled'), 0) AS payouts_amount,
                  COUNT(*) FILTER (WHERE direction = 'disbursement' AND status = ANY(ARRAY['created','processing','review'])) AS payouts_open,
                  COALESCE(SUM(amount_minor + COALESCE((fee_calculation->>'marzpay_payout_fee_minor')::numeric, 0))
                    FILTER (WHERE direction = 'disbursement' AND status = ANY(ARRAY['created','processing','review'])), 0) AS payouts_reserved,
                  COUNT(*) FILTER (WHERE reconciliation_status = 'review' OR status = 'review') AS needs_review,
                  COUNT(*) FILTER (WHERE direction = 'disbursement' AND status = 'settled'
                    AND NOT EXISTS (SELECT 1 FROM public.transactions t
                                     WHERE t.organization_id = pi.organization_id
                                       AND t.reference = pi.provider_reference || '-MPFEE')) AS payouts_without_charge,
                  MAX(updated_at) AS last_activity
             FROM public.payment_intents pi
            WHERE provider = 'marzpay'
            GROUP BY organization_id
         ),
         charges AS (
           SELECT t.organization_id, COUNT(*) AS charges_recorded, COALESCE(SUM(t.principal_minor), 0) AS charges_amount
             FROM public.transactions t
            WHERE t.transaction_type = 'fee' AND t.metadata->>'fee_kind' = 'marzpay_payout'
            GROUP BY t.organization_id
         )
         SELECT o.id AS organization_id, o.name AS organization_name,
                s.account_id, s.account_name,
                (SELECT COALESCE(SUM(l.amount), 0) FROM public.ledger l
                  WHERE l.organization_id = o.id AND l.account_id = s.account_id) AS books_balance,
                COALESCE(i.collections_settled, 0) AS collections_settled, COALESCE(i.collections_amount, 0) AS collections_amount,
                COALESCE(i.collection_fees, 0) AS collection_fees,
                COALESCE(i.payouts_settled, 0) AS payouts_settled, COALESCE(i.payouts_amount, 0) AS payouts_amount,
                COALESCE(i.payouts_open, 0) AS payouts_open, COALESCE(i.payouts_reserved, 0) AS payouts_reserved,
                COALESCE(i.needs_review, 0) AS needs_review, COALESCE(i.payouts_without_charge, 0) AS payouts_without_charge,
                COALESCE(ch.charges_recorded, 0) AS charges_recorded, COALESCE(ch.charges_amount, 0) AS charges_amount,
                i.last_activity
           FROM public.organizations o
           LEFT JOIN settlement s ON s.organization_id = o.id
           LEFT JOIN intents i ON i.organization_id = o.id
           LEFT JOIN charges ch ON ch.organization_id = o.id
          WHERE s.account_id IS NOT NULL OR i.organization_id IS NOT NULL
          ORDER BY o.name`
      ),
    ]);

    const organizations = books.rows.map((row) => ({
      ...row,
      books_balance: Number(row.books_balance),
      collections_amount: Number(row.collections_amount),
      collection_fees: Number(row.collection_fees),
      payouts_amount: Number(row.payouts_amount),
      payouts_reserved: Number(row.payouts_reserved),
      charges_amount: Number(row.charges_amount),
      collections_settled: Number(row.collections_settled),
      payouts_settled: Number(row.payouts_settled),
      payouts_open: Number(row.payouts_open),
      needs_review: Number(row.needs_review),
      payouts_without_charge: Number(row.payouts_without_charge),
      charges_recorded: Number(row.charges_recorded),
    }));
    const booksTotal = organizations.reduce((sum, row) => sum + row.books_balance, 0);
    const reservedTotal = organizations.reduce((sum, row) => sum + row.payouts_reserved, 0);
    const walletAvailable = balance.ok ? balance.wallet.available?.amount ?? null : null;

    return NextResponse.json({
      success: true,
      wallet: balance.ok ? balance.wallet : null,
      walletError: balance.ok ? null : balance.error,
      history: history.ok ? history.history : [],
      pagination: history.ok ? history.pagination : null,
      historyError: history.ok ? null : history.error,
      organizations,
      totals: {
        booksTotal,
        reservedTotal,
        walletAvailable,
        // Positive: the wallet holds more than Xhaira's books; negative: Xhaira's books show money the wallet does not have.
        difference: walletAvailable == null ? null : walletAvailable - booksTotal,
        payoutsWithoutCharge: organizations.reduce((sum, row) => sum + row.payouts_without_charge, 0),
        needsReview: organizations.reduce((sum, row) => sum + row.needs_review, 0),
      },
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Platform MarzPay wallet] Load failed:', error);
    return NextResponse.json({ success: false, error: 'Failed to load the MarzPay wallet' }, { status: 500 });
  }
}
