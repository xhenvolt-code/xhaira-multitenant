-- 1007: Developer write-off bringing CEVA's MarzPay account to UGX 0.
--
-- After 1006 corrected CEVA's MarzPay account
-- ("CEVA Commuunity Development Organization", 596fa505-3808-4fb8-b2b0-64ada3d8f364)
-- to UGX -18,000, the platform developer forgave the shortfall because it came
-- from faulty Xhaira code (missing payout charges, payouts booked as deposits).
-- One 'adjustment' transaction credits exactly the shortfall at the time it runs,
-- so the account lands on 0. Append-only, audited, and it runs only once
-- (reference CEVA-MARZPAY-WRITEOFF-1007) and only if the balance is negative.

BEGIN;

RESET ROLE;
SELECT set_config('app.organization_id', 'dee36382-d2be-4a93-bfaf-c1b388621623', true);

WITH shortfall AS (
  SELECT -SUM(amount) AS amount
    FROM public.ledger
   WHERE organization_id = 'dee36382-d2be-4a93-bfaf-c1b388621623'
     AND account_id = '596fa505-3808-4fb8-b2b0-64ada3d8f364'
  HAVING SUM(amount) < 0
),
src AS (
  SELECT s.amount,
         (SELECT created_by FROM public.payment_intents
           WHERE organization_id = 'dee36382-d2be-4a93-bfaf-c1b388621623'
           ORDER BY created_at DESC LIMIT 1) AS created_by
    FROM shortfall s
   WHERE NOT EXISTS (SELECT 1 FROM public.transactions
                      WHERE organization_id = 'dee36382-d2be-4a93-bfaf-c1b388621623'
                        AND reference = 'CEVA-MARZPAY-WRITEOFF-1007')
),
tx AS (
  INSERT INTO public.transactions (organization_id, description, transaction_type, reference, metadata, reason, principal_minor, created_by)
  SELECT 'dee36382-d2be-4a93-bfaf-c1b388621623', 'Developer write-off: shortfall caused by faulty payout recording', 'adjustment',
         'CEVA-MARZPAY-WRITEOFF-1007',
         jsonb_build_object('correction', '1007', 'kind', 'developer_write_off',
                            'account_id', '596fa505-3808-4fb8-b2b0-64ada3d8f364',
                            'transaction_scope', 'organization', 'transaction_type', 'adjustment',
                            'funded_by', 'Xhenvolt platform', 'follows', '1006'),
         'Developer write-off', s.amount, s.created_by
    FROM src s
  RETURNING id, principal_minor, metadata, created_by
),
ledger_rows AS (
  INSERT INTO public.ledger (organization_id, account_id, amount, currency, source_type, source_id,
                             description, category, entry_date, metadata, created_by)
  SELECT 'dee36382-d2be-4a93-bfaf-c1b388621623', '596fa505-3808-4fb8-b2b0-64ada3d8f364', tx.principal_minor, 'UGX',
         'adjustment', tx.id, 'Developer write-off (Xhenvolt): faulty payout recording', 'correction', CURRENT_DATE,
         tx.metadata, tx.created_by
    FROM tx
  RETURNING source_id
)
INSERT INTO public.audit_logs (organization_id, user_id, action, entity_type, entity_id, details)
SELECT 'dee36382-d2be-4a93-bfaf-c1b388621623', tx.created_by, 'ADJUSTMENT', 'organization_transaction', tx.id,
       jsonb_build_object('correction', '1007', 'reason', 'Developer write-off of shortfall caused by faulty code',
                          'amount', tx.principal_minor, 'currency', 'UGX')
  FROM tx;

COMMIT;
