BEGIN;

DO $$
BEGIN
  IF to_regclass('public.staff') IS NULL OR to_regclass('public.accounts') IS NULL THEN
    RAISE EXCEPTION 'public.staff and public.accounts must exist before adding staff salary accounts';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'staff' AND column_name = 'organization_id'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'accounts' AND column_name = 'organization_id'
  ) OR to_regprocedure('public.enforce_same_organization_reference()') IS NULL THEN
    RAISE EXCEPTION 'Organization-scoped staff/account schema is required before this migration';
  END IF;
END;
$$;

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS salary_account_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.staff'::regclass
       AND conname = 'staff_salary_account_id_fkey'
  ) THEN
    ALTER TABLE public.staff
      ADD CONSTRAINT staff_salary_account_id_fkey
      FOREIGN KEY (salary_account_id)
      REFERENCES public.accounts(id)
      ON DELETE SET NULL;
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_staff_salary_account_id
  ON public.staff (salary_account_id)
  WHERE salary_account_id IS NOT NULL;

DROP TRIGGER IF EXISTS org_ref_staff_salary_account_id ON public.staff;
CREATE TRIGGER org_ref_staff_salary_account_id
  BEFORE INSERT OR UPDATE OF salary_account_id, organization_id ON public.staff
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_same_organization_reference(
    'salary_account_id', 'public', 'accounts', 'id'
  );

COMMIT;
