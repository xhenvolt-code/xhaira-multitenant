BEGIN;

-- `organizations.slug` is the canonical organization code. Keep branding
-- preferences and stored logos available for every signed-in tenant.
ALTER TABLE public.company_branding
  ADD COLUMN IF NOT EXISTS sidebar_app_name_mode TEXT NOT NULL DEFAULT 'organization_code',
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

ALTER TABLE public.company_branding
  ALTER COLUMN sidebar_app_name_mode SET DEFAULT 'organization_code',
  DROP CONSTRAINT IF EXISTS company_branding_sidebar_app_name_mode_check;

ALTER TABLE public.company_branding
  ADD CONSTRAINT company_branding_sidebar_app_name_mode_check
  CHECK (sidebar_app_name_mode IN ('xhaira', 'organization_name', 'organization_code'));

UPDATE public.company_branding
   SET sidebar_app_name_mode = 'organization_code',
       use_organization_name_as_app_name = false;

COMMIT;
