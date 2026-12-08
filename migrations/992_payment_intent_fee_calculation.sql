BEGIN;

-- Used to retain the fee breakdown applied when a payment intent was created.
-- Some databases have not applied the original fee engine migration yet.
ALTER TABLE public.payment_intents
  ADD COLUMN IF NOT EXISTS fee_calculation JSONB NOT NULL DEFAULT '{}'::JSONB;

COMMIT;
