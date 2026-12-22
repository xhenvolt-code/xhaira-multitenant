/**
 * Permanent member deletion is only for members with no money history.
 * Posted transactions are immutable in the database, and removing MarzPay
 * payments, disbursed loans, shares or dividends would leave the
 * organization's books wrong. Those members stay in Trash.
 */
export const MEMBER_MONEY_HISTORY_SQL = `
  SELECT m.id,
         (SELECT COUNT(DISTINCT le.transaction_id)::int
            FROM public.ledger_entries le
            JOIN public.member_accounts ma ON ma.id = le.member_account_id
           WHERE ma.member_id = m.id) AS transactions,
         (SELECT COUNT(*)::int
            FROM public.payment_intents pi
            JOIN public.member_accounts ma ON ma.id = pi.member_account_id
           WHERE ma.member_id = m.id
             AND (pi.status NOT IN ('failed', 'expired') OR pi.transaction_id IS NOT NULL
                  OR pi.reconciliation_adjustment_transaction_id IS NOT NULL)) AS payments,
         (SELECT COUNT(*)::int
            FROM public.loans l
           WHERE (l.member_id = m.id OR l.member_account_id IN (SELECT id FROM public.member_accounts WHERE member_id = m.id))
             AND (l.status NOT IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')
                  OR l.disbursed_at IS NOT NULL OR l.disbursement_transaction_id IS NOT NULL
                  OR COALESCE(l.disbursed_amount, 0) > 0 OR COALESCE(l.total_paid, 0) > 0)) AS loans,
         (SELECT COUNT(*)::int FROM public.shares s WHERE s.member_id = m.id) AS shares,
         (SELECT COUNT(*)::int FROM public.dividends d WHERE d.member_id = m.id) AS dividends
    FROM public.members m
   WHERE m.organization_id = $1 AND m.id = ANY($2::uuid[])`;

const LABELS = [
  ['transactions', 'transaction', 'transactions'],
  ['payments', 'MarzPay payment', 'MarzPay payments'],
  ['loans', 'disbursed loan', 'disbursed loans'],
  ['shares', 'share record', 'share records'],
  ['dividends', 'dividend', 'dividends'],
];

/** "9 transactions, 1 disbursed loan", or null when there is no money history. */
export function describeMoneyHistory(row) {
  const parts = LABELS
    .filter(([key]) => Number(row?.[key]) > 0)
    .map(([key, one, many]) => `${row[key]} ${Number(row[key]) === 1 ? one : many}`);
  return parts.length ? parts.join(', ') : null;
}
