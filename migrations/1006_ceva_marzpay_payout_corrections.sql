-- 1006: Correct CEVA's MarzPay account for payouts recorded wrongly.
--
-- CEVA COMMUNITY DEVELOPMENT ORGANIZATION (dee36382-d2be-4a93-bfaf-c1b388621623),
-- MarzPay account "CEVA Commuunity Development Organization"
-- (596fa505-3808-4fb8-b2b0-64ada3d8f364). Requested by the organization's owner
-- on 19 Dec 2026.
--
-- 1. MarzPay payout charges. MarzPay takes a flat charge from the wallet for
--    every payout but never reported it, so none of CEVA's 11 payouts recorded
--    one. Each gets the charge from MarzPay's published Uganda price list
--    (UGX 1,000 up to 50,000; 1,500 to 300,000; 2,800 to 750,000; 5,000 above)
--    as its own 'fee' transaction, exactly as the payout code now posts it
--    (reference <payout reference>-MPFEE). Today's (19 Dec) first, then earlier.
-- 2. Three test payouts on 7-8 Dec (UGX 1,000, 3,000 and 1,500) were completed
--    by MarzPay but booked as deposits, so they added money instead of taking
--    it out. Each gets one 'reversal' transaction (reference <ref>-FIX) with two
--    ledger lines: one cancelling the wrong deposit and one recording the
--    withdrawal.
--
-- Append-only: no existing row is changed. Every step skips payouts already
-- corrected, so running this file again changes nothing. Each correction has
-- an audit_logs row.

BEGIN;

RESET ROLE;
SELECT set_config('app.organization_id', 'dee36382-d2be-4a93-bfaf-c1b388621623', true);

-- 1a/1b. Payout charges: today's first, then the earlier ones.
WITH src AS (
  SELECT pi.id AS intent_id, pi.provider_reference, pi.provider_uuid, pi.transaction_id,
         pi.settlement_account_id, pi.created_by, pi.settled_at,
         CASE WHEN pi.amount_minor <= 50000 THEN 1000
              WHEN pi.amount_minor <= 300000 THEN 1500
              WHEN pi.amount_minor <= 750000 THEN 2800
              ELSE 5000 END AS fee
    FROM public.payment_intents pi
   WHERE pi.organization_id = 'dee36382-d2be-4a93-bfaf-c1b388621623'
     AND pi.provider = 'marzpay' AND pi.direction = 'disbursement'
     AND pi.status = 'settled' AND pi.transaction_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.transactions t
                      WHERE t.organization_id = pi.organization_id
                        AND t.reference = pi.provider_reference || '-MPFEE')
   ORDER BY (pi.settled_at AT TIME ZONE 'Africa/Kampala')::date = DATE '2026-12-19' DESC, pi.settled_at
),
tx AS (
  INSERT INTO public.transactions (organization_id, description, transaction_type, reference, metadata, reason, principal_minor, created_by)
  SELECT 'dee36382-d2be-4a93-bfaf-c1b388621623', 'MarzPay payout charge', 'fee', s.provider_reference || '-MPFEE',
         jsonb_build_object('provider', 'marzpay', 'fee_kind', 'marzpay_payout', 'fee_source', 'price_list_backfill',
                            'charge_for_transaction_id', s.transaction_id, 'payment_intent_id', s.intent_id,
                            'provider_uuid', s.provider_uuid, 'account_id', s.settlement_account_id,
                            'payment_method', 'mobile_money', 'transaction_scope', 'organization',
                            'transaction_type', 'fee', 'correction', '1006'),
         'MarzPay payout charge', s.fee, s.created_by
    FROM src s
  RETURNING id, reference, principal_minor, metadata, created_by
),
ledger_rows AS (
  INSERT INTO public.ledger (organization_id, account_id, amount, currency, source_type, source_id,
                             description, category, entry_date, metadata, created_by)
  SELECT 'dee36382-d2be-4a93-bfaf-c1b388621623', (tx.metadata->>'account_id')::uuid, -tx.principal_minor, 'UGX', 'fee', tx.id,
         'MarzPay payout charge', 'fees', CURRENT_DATE, tx.metadata, tx.created_by
    FROM tx
  RETURNING source_id
)
INSERT INTO public.audit_logs (organization_id, user_id, action, entity_type, entity_id, details)
SELECT 'dee36382-d2be-4a93-bfaf-c1b388621623', tx.created_by, 'ADJUSTMENT', 'organization_transaction', tx.id,
       jsonb_build_object('correction', '1006', 'reason', 'MarzPay payout charge was not recorded',
                          'amount', tx.principal_minor, 'currency', 'UGX', 'reference', tx.reference)
  FROM tx;

-- 2. Test payouts booked as deposits.
WITH src AS (
  SELECT pi.id AS intent_id, pi.provider_reference, pi.transaction_id, pi.settlement_account_id,
         pi.created_by, pi.amount_minor, l.id AS wrong_ledger_id
    FROM public.payment_intents pi
    JOIN public.ledger l ON l.source_id = pi.transaction_id AND l.organization_id = pi.organization_id
   WHERE pi.organization_id = 'dee36382-d2be-4a93-bfaf-c1b388621623'
     AND pi.provider = 'marzpay' AND pi.direction = 'disbursement' AND pi.status = 'settled'
     AND l.source_type = 'deposit' AND l.amount > 0
     AND NOT EXISTS (SELECT 1 FROM public.transactions t
                      WHERE t.organization_id = pi.organization_id
                        AND t.reference = pi.provider_reference || '-FIX')
),
tx AS (
  INSERT INTO public.transactions (organization_id, description, transaction_type, reference, metadata, reason, principal_minor, created_by)
  SELECT 'dee36382-d2be-4a93-bfaf-c1b388621623', 'Correction: mobile money payout was recorded as a deposit', 'reversal',
         s.provider_reference || '-FIX',
         jsonb_build_object('correction', '1006', 'corrects_transaction_id', s.transaction_id,
                            'corrects_ledger_id', s.wrong_ledger_id, 'payment_intent_id', s.intent_id,
                            'account_id', s.settlement_account_id, 'payout_amount', s.amount_minor,
                            'transaction_scope', 'organization', 'transaction_type', 'reversal',
                            'payment_method', 'mobile_money'),
         'Payout recorded as a deposit', s.amount_minor, s.created_by
    FROM src s
  RETURNING id, reference, principal_minor, metadata, created_by
),
ledger_rows AS (
  INSERT INTO public.ledger (organization_id, account_id, amount, currency, source_type, source_id,
                             description, category, entry_date, metadata, created_by)
  SELECT 'dee36382-d2be-4a93-bfaf-c1b388621623', (tx.metadata->>'account_id')::uuid, line.amount, 'UGX', line.source_type, tx.id,
         line.description, 'correction', CURRENT_DATE, tx.metadata, tx.created_by
    FROM tx
   CROSS JOIN LATERAL (VALUES
     (-tx.principal_minor, 'reversal', 'Cancel deposit wrongly recorded for a payout'),
     (-tx.principal_minor, 'withdrawal', 'Mobile money payout (corrected)')
   ) AS line(amount, source_type, description)
  RETURNING source_id
)
INSERT INTO public.audit_logs (organization_id, user_id, action, entity_type, entity_id, details)
SELECT 'dee36382-d2be-4a93-bfaf-c1b388621623', tx.created_by, 'ADJUSTMENT', 'organization_transaction', tx.id,
       jsonb_build_object('correction', '1006', 'reason', 'Payout was recorded as a deposit',
                          'amount', -2 * tx.principal_minor, 'currency', 'UGX', 'reference', tx.reference)
  FROM tx;

COMMIT;
