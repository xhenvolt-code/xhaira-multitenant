BEGIN;

DO $$
BEGIN
  IF to_regclass('public.community_beneficiaries') IS NULL
     OR to_regclass('public.community_audit_events') IS NULL
     OR to_regprocedure('public.current_organization_id()') IS NULL
     OR to_regprocedure('public.enforce_same_organization_reference()') IS NULL
     OR to_regclass('public.users') IS NULL
     OR to_regclass('public.permissions') IS NULL
     OR to_regclass('public.role_permissions') IS NULL THEN
    RAISE EXCEPTION 'Apply 993_community_beneficiary_registry.sql before 994_community_household_management.sql';
  END IF;
END;
$$;

-- Enforce that staff/user references in this module belong to the same tenant.
DROP TRIGGER IF EXISTS community_beneficiaries_assigned_officer_same_org ON public.community_beneficiaries;
CREATE TRIGGER community_beneficiaries_assigned_officer_same_org
  BEFORE INSERT OR UPDATE OF assigned_officer_id ON public.community_beneficiaries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('assigned_officer_id', 'public', 'users', 'id');
DROP TRIGGER IF EXISTS community_beneficiaries_created_by_same_org ON public.community_beneficiaries;
CREATE TRIGGER community_beneficiaries_created_by_same_org
  BEFORE INSERT OR UPDATE OF created_by ON public.community_beneficiaries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('created_by', 'public', 'users', 'id');
DROP TRIGGER IF EXISTS community_beneficiaries_updated_by_same_org ON public.community_beneficiaries;
CREATE TRIGGER community_beneficiaries_updated_by_same_org
  BEFORE INSERT OR UPDATE OF updated_by ON public.community_beneficiaries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('updated_by', 'public', 'users', 'id');
CREATE TABLE IF NOT EXISTS public.community_households (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  household_number VARCHAR(32) NOT NULL,
  household_name VARCHAR(180),
  primary_contact_name VARCHAR(240),
  primary_contact_phone VARCHAR(40),
  country VARCHAR(100),
  district VARCHAR(120),
  sub_county VARCHAR(120),
  parish VARCHAR(120),
  village VARCHAR(120),
  location_description TEXT,
  identified_needs JSONB NOT NULL DEFAULT '[]'::JSONB
    CHECK (jsonb_typeof(identified_needs) = 'array'),
  assigned_officer_id UUID,
  status VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive', 'archived')),
  created_by UUID,
  updated_by UUID,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, household_number)
);

CREATE TABLE IF NOT EXISTS public.community_household_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  household_id UUID NOT NULL,
  beneficiary_id UUID NOT NULL,
  relationship_to_head VARCHAR(100),
  is_head BOOLEAN NOT NULL DEFAULT FALSE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at TIMESTAMPTZ,
  assigned_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (organization_id, household_id)
    REFERENCES public.community_households (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, beneficiary_id)
    REFERENCES public.community_beneficiaries (organization_id, id) ON DELETE RESTRICT,
  CHECK (left_at IS NULL OR left_at >= joined_at)
);

DROP TRIGGER IF EXISTS community_households_assigned_officer_same_org ON public.community_households;
CREATE TRIGGER community_households_assigned_officer_same_org
  BEFORE INSERT OR UPDATE OF assigned_officer_id ON public.community_households
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('assigned_officer_id', 'public', 'users', 'id');
DROP TRIGGER IF EXISTS community_households_created_by_same_org ON public.community_households;
CREATE TRIGGER community_households_created_by_same_org
  BEFORE INSERT OR UPDATE OF created_by ON public.community_households
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('created_by', 'public', 'users', 'id');
DROP TRIGGER IF EXISTS community_households_updated_by_same_org ON public.community_households;
CREATE TRIGGER community_households_updated_by_same_org
  BEFORE INSERT OR UPDATE OF updated_by ON public.community_households
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('updated_by', 'public', 'users', 'id');
DROP TRIGGER IF EXISTS community_household_members_assigned_by_same_org ON public.community_household_members;
CREATE TRIGGER community_household_members_assigned_by_same_org
  BEFORE INSERT OR UPDATE OF assigned_by ON public.community_household_members
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('assigned_by', 'public', 'users', 'id');

CREATE UNIQUE INDEX IF NOT EXISTS uq_community_household_current_member
  ON public.community_household_members (organization_id, beneficiary_id)
  WHERE left_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_community_household_current_head
  ON public.community_household_members (organization_id, household_id)
  WHERE is_head = TRUE AND left_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_community_households_location
  ON public.community_households (organization_id, district, sub_county, village)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_community_households_officer
  ON public.community_households (organization_id, assigned_officer_id)
  WHERE assigned_officer_id IS NOT NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_community_household_members_household
  ON public.community_household_members (organization_id, household_id, joined_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_household_members_beneficiary
  ON public.community_household_members (organization_id, beneficiary_id, joined_at DESC);

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['community_households', 'community_household_members'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies AS policies
       WHERE policies.schemaname = 'public' AND policies.tablename = table_name
         AND policies.policyname = 'organization_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY organization_isolation ON public.%I USING (organization_id = public.current_organization_id()) WITH CHECK (organization_id = public.current_organization_id())',
        table_name
      );
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO xhaira_runtime', table_name);
  END LOOP;
END;
$$;

INSERT INTO public.permissions (module, action, description, name)
VALUES
  ('households', 'view', 'View organization household profiles and memberships', 'households_view'),
  ('households', 'create', 'Register households', 'households_create'),
  ('households', 'update', 'Edit household profiles', 'households_update'),
  ('households', 'archive', 'Archive household profiles', 'households_archive'),
  ('households', 'members_manage', 'Add, remove and assign household members', 'households_members_manage')
ON CONFLICT (module, action) DO UPDATE SET description = EXCLUDED.description;

-- Carry forward only the equivalent beneficiary permissions. Restricted needs
-- and notes still use beneficiaries.sensitive_view and are never auto-granted.
INSERT INTO public.role_permissions (role_id, permission_id, organization_id)
SELECT rp.role_id, household_permission.id, rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions beneficiary_permission ON beneficiary_permission.id = rp.permission_id
  JOIN public.permissions household_permission
    ON household_permission.module = 'households'
   AND household_permission.action = CASE beneficiary_permission.action
     WHEN 'view' THEN 'view'
     WHEN 'create' THEN 'create'
     WHEN 'update' THEN 'update'
     WHEN 'archive' THEN 'archive'
   END
 WHERE beneficiary_permission.module = 'beneficiaries'
   AND beneficiary_permission.action IN ('view', 'create', 'update', 'archive')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id, organization_id)
SELECT rp.role_id, household_permission.id, rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions beneficiary_permission ON beneficiary_permission.id = rp.permission_id
  JOIN public.permissions household_permission
    ON household_permission.module = 'households' AND household_permission.action = 'members_manage'
 WHERE beneficiary_permission.module = 'beneficiaries' AND beneficiary_permission.action = 'update'
ON CONFLICT DO NOTHING;

COMMIT;
