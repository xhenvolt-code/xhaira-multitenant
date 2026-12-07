-- Repair schema drift used by the staff API and its non-fatal error logger.
-- Idempotent: safe to apply when some or all of the columns/tables already exist.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.staff') IS NULL
     OR to_regclass('public.roles') IS NULL
     OR to_regclass('public.organizations') IS NULL THEN
    RAISE EXCEPTION 'Apply organization, roles, and staff base migrations before 987_staff_schema_recovery.sql';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'staff' AND column_name = 'organization_id'
  ) THEN
    RAISE EXCEPTION 'Apply organization multitenancy migration 956 before 987_staff_schema_recovery.sql';
  END IF;
END;
$$;

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS role_id UUID,
  ADD COLUMN IF NOT EXISTS name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS role VARCHAR(255),
  ADD COLUMN IF NOT EXISTS status VARCHAR(50) NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS joined_at DATE DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS email VARCHAR(255),
  ADD COLUMN IF NOT EXISTS phone VARCHAR(50),
  ADD COLUMN IF NOT EXISTS department VARCHAR(100),
  ADD COLUMN IF NOT EXISTS department_id UUID,
  ADD COLUMN IF NOT EXISTS position VARCHAR(255),
  ADD COLUMN IF NOT EXISTS salary NUMERIC(15,2),
  ADD COLUMN IF NOT EXISTS salary_currency VARCHAR(10) NOT NULL DEFAULT 'UGX',
  ADD COLUMN IF NOT EXISTS salary_account_id UUID,
  ADD COLUMN IF NOT EXISTS manager_id UUID,
  ADD COLUMN IF NOT EXISTS hire_date DATE,
  ADD COLUMN IF NOT EXISTS photo_url TEXT,
  ADD COLUMN IF NOT EXISTS user_id UUID,
  ADD COLUMN IF NOT EXISTS linked_user_id UUID,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS account_status VARCHAR(20) NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_staff_role_id ON public.staff (role_id);
CREATE INDEX IF NOT EXISTS idx_staff_department_id ON public.staff (department_id);
CREATE INDEX IF NOT EXISTS idx_staff_salary_account_id
  ON public.staff (salary_account_id) WHERE salary_account_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.system_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  level VARCHAR(20) NOT NULL DEFAULT 'error'
    CHECK (level IN ('info', 'warn', 'error', 'critical')),
  module VARCHAR(100),
  action VARCHAR(100),
  message TEXT NOT NULL,
  details JSONB,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  entity_type VARCHAR(100),
  entity_id UUID,
  ip_address VARCHAR(45),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.system_logs
  ADD COLUMN IF NOT EXISTS organization_id UUID DEFAULT public.current_organization_id(),
  ADD COLUMN IF NOT EXISTS level VARCHAR(20) NOT NULL DEFAULT 'error',
  ADD COLUMN IF NOT EXISTS module VARCHAR(100),
  ADD COLUMN IF NOT EXISTS action VARCHAR(100),
  ADD COLUMN IF NOT EXISTS message TEXT,
  ADD COLUMN IF NOT EXISTS details JSONB,
  ADD COLUMN IF NOT EXISTS user_id UUID,
  ADD COLUMN IF NOT EXISTS entity_type VARCHAR(100),
  ADD COLUMN IF NOT EXISTS entity_id UUID,
  ADD COLUMN IF NOT EXISTS ip_address VARCHAR(45),
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

UPDATE public.system_logs SET message = 'Unspecified system event' WHERE message IS NULL;
ALTER TABLE public.system_logs ALTER COLUMN message SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_system_logs_level ON public.system_logs (level);
CREATE INDEX IF NOT EXISTS idx_system_logs_module ON public.system_logs (module);
CREATE INDEX IF NOT EXISTS idx_system_logs_user_id ON public.system_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_system_logs_created_at ON public.system_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_logs_organization_created_at
  ON public.system_logs (organization_id, created_at DESC);

ALTER TABLE public.system_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS organization_isolation ON public.system_logs;
CREATE POLICY organization_isolation ON public.system_logs
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.system_logs TO xhaira_runtime;

COMMIT;
