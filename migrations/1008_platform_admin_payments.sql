-- Lets a platform administrator start MarzPay deposits and withdrawals for an
-- organization's account from /app/platform/finance. Platform administrators
-- are not organization users, so the payment records who started it in
-- platform_admin_id instead of created_by. Exactly one of the two is set.
-- Existing payments are unchanged.
BEGIN;

ALTER TABLE public.payment_intents
  ADD COLUMN IF NOT EXISTS platform_admin_id UUID REFERENCES public.platform_admins(id) ON DELETE RESTRICT;

ALTER TABLE public.payment_intents ALTER COLUMN created_by DROP NOT NULL;

ALTER TABLE public.payment_intents DROP CONSTRAINT IF EXISTS payment_intents_one_initiator_check;
ALTER TABLE public.payment_intents
  ADD CONSTRAINT payment_intents_one_initiator_check
  CHECK ((created_by IS NULL) <> (platform_admin_id IS NULL));

COMMIT;
