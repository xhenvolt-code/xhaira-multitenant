BEGIN;

DO $$
BEGIN
  IF to_regclass('public.organizations') IS NULL
     OR to_regprocedure('public.current_organization_id()') IS NULL
     OR to_regclass('public.permissions') IS NULL
     OR to_regclass('public.role_permissions') IS NULL THEN
    RAISE EXCEPTION 'Apply organization context and RBAC migrations before 993_community_beneficiary_registry.sql';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.community_beneficiary_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  name VARCHAR(120) NOT NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, name)
);

CREATE TABLE IF NOT EXISTS public.community_beneficiaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  beneficiary_number VARCHAR(32) NOT NULL,
  first_name VARCHAR(120) NOT NULL,
  middle_name VARCHAR(120),
  last_name VARCHAR(120),
  preferred_name VARCHAR(120),
  date_of_birth DATE,
  estimated_age SMALLINT CHECK (estimated_age IS NULL OR estimated_age BETWEEN 0 AND 130),
  gender VARCHAR(40),
  phone VARCHAR(40),
  alternative_phone VARCHAR(40),
  email VARCHAR(254),
  guardian_name VARCHAR(240),
  guardian_relationship VARCHAR(100),
  guardian_phone VARCHAR(40),
  country VARCHAR(100),
  district VARCHAR(120),
  sub_county VARCHAR(120),
  parish VARCHAR(120),
  village VARCHAR(120),
  location_description TEXT,
  photo_url TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'active'
    CHECK (status IN ('draft', 'pending_verification', 'active', 'under_assessment', 'receiving_support', 'temporarily_inactive', 'referred', 'exited', 'deceased', 'archived')),
  assigned_officer_id UUID,
  registration_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT,
  custom_fields JSONB NOT NULL DEFAULT '{}'::JSONB
    CHECK (jsonb_typeof(custom_fields) = 'object'),
  created_by UUID,
  updated_by UUID,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, beneficiary_number),
  CHECK (date_of_birth IS NULL OR date_of_birth <= CURRENT_DATE),
  CHECK (date_of_birth IS NULL OR estimated_age IS NULL)
);

CREATE TABLE IF NOT EXISTS public.community_beneficiary_category_links (
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  beneficiary_id UUID NOT NULL,
  category_id UUID NOT NULL,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, beneficiary_id, category_id),
  FOREIGN KEY (organization_id, beneficiary_id)
    REFERENCES public.community_beneficiaries (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, category_id)
    REFERENCES public.community_beneficiary_categories (organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.community_beneficiary_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  beneficiary_id UUID NOT NULL,
  consent_type VARCHAR(60) NOT NULL,
  provided_by VARCHAR(240) NOT NULL,
  provider_relationship VARCHAR(100),
  consent_scope TEXT NOT NULL,
  consent_method VARCHAR(40),
  status VARCHAR(20) NOT NULL DEFAULT 'granted'
    CHECK (status IN ('granted', 'declined', 'withdrawn', 'expired')),
  consented_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  withdrawn_at TIMESTAMPTZ,
  evidence_reference TEXT,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (organization_id, beneficiary_id)
    REFERENCES public.community_beneficiaries (organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.community_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  actor_user_id UUID,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_community_beneficiaries_search
  ON public.community_beneficiaries (organization_id, lower(first_name), lower(last_name));
CREATE INDEX IF NOT EXISTS idx_community_beneficiaries_status
  ON public.community_beneficiaries (organization_id, status, created_at DESC)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_community_beneficiaries_officer
  ON public.community_beneficiaries (organization_id, assigned_officer_id)
  WHERE assigned_officer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_community_category_links_category
  ON public.community_beneficiary_category_links (organization_id, category_id, beneficiary_id);
CREATE INDEX IF NOT EXISTS idx_community_audit_events_entity
  ON public.community_audit_events (organization_id, entity_type, entity_id, created_at DESC);

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'community_beneficiary_categories', 'community_beneficiaries',
    'community_beneficiary_category_links', 'community_beneficiary_consents',
    'community_audit_events'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies AS policies
       WHERE policies.schemaname = 'public' AND policies.tablename = table_name AND policies.policyname = 'organization_isolation'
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
  ('community', 'view', 'View community development records', 'community_view'),
  ('beneficiaries', 'view', 'View beneficiary profiles and registry', 'beneficiaries_view'),
  ('beneficiaries', 'create', 'Register beneficiaries', 'beneficiaries_create'),
  ('beneficiaries', 'update', 'Edit beneficiary profiles', 'beneficiaries_update'),
  ('beneficiaries', 'archive', 'Archive beneficiary profiles', 'beneficiaries_archive'),
  ('beneficiaries', 'sensitive_view', 'View restricted beneficiary information', 'beneficiaries_sensitive_view'),
  ('beneficiaries', 'consent_manage', 'Record and manage beneficiary consent', 'beneficiaries_consent_manage'),
  ('community_settings', 'manage', 'Manage community module categories and settings', 'community_settings_manage')
ON CONFLICT (module, action) DO UPDATE SET description = EXCLUDED.description;

-- Keep beneficiary visibility aligned with existing member visibility; create and
-- update/archive access remain explicit so organizations can apply least privilege.
INSERT INTO public.role_permissions (role_id, permission_id, organization_id)
SELECT rp.role_id, beneficiary_view.id, rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions member_view ON member_view.id = rp.permission_id
  JOIN public.permissions beneficiary_view
    ON beneficiary_view.module = 'beneficiaries' AND beneficiary_view.action = 'view'
 WHERE member_view.module = 'members' AND member_view.action = 'view'
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id, organization_id)
SELECT rp.role_id, new_permission.id, rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions source_permission ON source_permission.id = rp.permission_id
  JOIN public.permissions new_permission ON new_permission.module = CASE source_permission.action
    WHEN 'view' THEN 'community'
    WHEN 'create' THEN 'beneficiaries'
    WHEN 'update' THEN 'beneficiaries'
    WHEN 'delete' THEN 'beneficiaries'
  END AND new_permission.action = CASE source_permission.action
    WHEN 'view' THEN 'view'
    WHEN 'create' THEN 'create'
    WHEN 'update' THEN 'update'
    WHEN 'delete' THEN 'archive'
  END
 WHERE source_permission.module = 'members'
   AND source_permission.action IN ('view', 'create', 'update', 'delete')
ON CONFLICT DO NOTHING;

COMMIT;
