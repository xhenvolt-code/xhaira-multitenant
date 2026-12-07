-- Ensure every staff member has an internal employee wallet for payroll credits.
-- Existing employee wallet balances remain ledger-derived; new wallets start at zero.

BEGIN;

CREATE TABLE IF NOT EXISTS public.employee_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT,
  balance NUMERIC(15,2) NOT NULL DEFAULT 0,
  currency VARCHAR(3) NOT NULL DEFAULT 'UGX',
  status VARCHAR(50) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'closed')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF to_regclass('public.staff') IS NULL
     OR to_regclass('public.accounts') IS NULL
     OR to_regclass('public.employee_accounts') IS NULL THEN
    RAISE EXCEPTION 'Apply the staff, accounts, and employee_accounts migrations before 986_staff_salary_wallets.sql';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'staff' AND column_name = 'organization_id'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'accounts' AND column_name = 'organization_id'
  ) THEN
    RAISE EXCEPTION 'Apply organization multitenancy migration 956 before creating salary wallets';
  END IF;
END;
$$;

ALTER TABLE public.employee_accounts
  ADD COLUMN IF NOT EXISTS organization_id UUID,
  ADD COLUMN IF NOT EXISTS balance NUMERIC(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS currency VARCHAR(3) NOT NULL DEFAULT 'UGX',
  ADD COLUMN IF NOT EXISTS status VARCHAR(50) NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

UPDATE public.employee_accounts ea
   SET organization_id = s.organization_id
  FROM public.staff s
 WHERE ea.staff_id = s.id
   AND ea.organization_id IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.employee_accounts WHERE organization_id IS NULL) THEN
    RAISE EXCEPTION 'Could not determine an organization for every employee account; repair orphaned wallets before retrying';
  END IF;
END;
$$;

ALTER TABLE public.employee_accounts
  ALTER COLUMN organization_id SET DEFAULT public.current_organization_id(),
  ALTER COLUMN organization_id SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_organization_id_id
  ON public.staff (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_accounts_organization_id_id
  ON public.accounts (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_accounts_organization_id_id
  ON public.employee_accounts (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_accounts_organization_staff_id
  ON public.employee_accounts (organization_id, staff_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.employee_accounts'::regclass AND conname = 'employee_accounts_staff_org_fkey') THEN
    ALTER TABLE public.employee_accounts
      ADD CONSTRAINT employee_accounts_staff_org_fkey
      FOREIGN KEY (organization_id, staff_id)
      REFERENCES public.staff (organization_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.employee_accounts'::regclass AND conname = 'employee_accounts_account_org_fkey') THEN
    ALTER TABLE public.employee_accounts
      ADD CONSTRAINT employee_accounts_account_org_fkey
      FOREIGN KEY (organization_id, account_id)
      REFERENCES public.accounts (organization_id, id) ON DELETE RESTRICT;
  END IF;
END;
$$;
-- Create internal UGX account records for staff who do not yet have a wallet.
INSERT INTO public.accounts
  (organization_id, name, type, currency, description, is_active, status)
SELECT s.organization_id,
       'Staff wallet ' || s.id::text,
       'internal', 'UGX',
       'Internal salary wallet for staff member ' || s.id::text,
       TRUE, 'active'
  FROM public.staff s
 WHERE NOT EXISTS (
         SELECT 1 FROM public.employee_accounts ea
          WHERE ea.organization_id = s.organization_id AND ea.staff_id = s.id
       )
   AND NOT EXISTS (
         SELECT 1 FROM public.accounts a
          WHERE a.organization_id = s.organization_id
            AND a.name = 'Staff wallet ' || s.id::text
            AND a.type = 'internal' AND a.currency = 'UGX'
       );

-- Link each new internal account to its employee wallet. Existing balances are
-- not copied or modified because employee wallet balances are computed from ledger entries.
INSERT INTO public.employee_accounts
  (organization_id, staff_id, account_id, balance, currency, status)
SELECT s.organization_id, s.id, a.id, 0, 'UGX', 'active'
  FROM public.staff s
  JOIN public.accounts a
    ON a.organization_id = s.organization_id
   AND a.name = 'Staff wallet ' || s.id::text
   AND a.type = 'internal'
   AND a.currency = 'UGX'
 WHERE NOT EXISTS (
         SELECT 1 FROM public.employee_accounts ea
          WHERE ea.organization_id = s.organization_id AND ea.staff_id = s.id
       )
ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_employee_accounts_organization_staff
  ON public.employee_accounts (organization_id, staff_id);

ALTER TABLE public.employee_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_accounts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS organization_isolation ON public.employee_accounts;
CREATE POLICY organization_isolation ON public.employee_accounts
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.employee_accounts TO xhaira_runtime;

COMMIT;
