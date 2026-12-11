BEGIN;

DO $$
BEGIN
  IF to_regclass('public.community_beneficiaries') IS NULL
     OR to_regclass('public.community_beneficiary_categories') IS NULL
     OR to_regclass('public.community_audit_events') IS NULL
     OR to_regclass('public.community_documents') IS NULL
     OR to_regprocedure('public.current_organization_id()') IS NULL
     OR to_regprocedure('public.enforce_same_organization_reference()') IS NULL THEN
    RAISE EXCEPTION 'Apply the community registry and organization-context migrations before 996_community_programmes_and_projects.sql';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.community_programmes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id() REFERENCES public.organizations(id) ON DELETE RESTRICT,
  programme_code VARCHAR(40) NOT NULL,
  name VARCHAR(180) NOT NULL,
  description TEXT,
  objectives TEXT,
  target_population TEXT,
  starts_on DATE,
  ends_on DATE,
  manager_user_id UUID,
  budget_amount NUMERIC(18,2) CHECK (budget_amount IS NULL OR budget_amount >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'UGX',
  funding_source VARCHAR(180),
  geographical_coverage TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'planned'
    CHECK (status IN ('draft','planned','active','paused','completed','cancelled','archived')),
  expected_outcomes TEXT,
  actual_outcomes TEXT,
  notes TEXT,
  created_by UUID,
  updated_by UUID,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,programme_code),
  CHECK (starts_on IS NULL OR ends_on IS NULL OR ends_on >= starts_on)
);

CREATE TABLE IF NOT EXISTS public.community_programme_categories (
  organization_id UUID NOT NULL DEFAULT public.current_organization_id() REFERENCES public.organizations(id) ON DELETE RESTRICT,
  programme_id UUID NOT NULL,
  category_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id,programme_id,category_id),
  FOREIGN KEY (organization_id,programme_id) REFERENCES public.community_programmes(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,category_id) REFERENCES public.community_beneficiary_categories(organization_id,id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.community_programme_officers (
  organization_id UUID NOT NULL DEFAULT public.current_organization_id() REFERENCES public.organizations(id) ON DELETE RESTRICT,
  programme_id UUID NOT NULL,
  user_id UUID NOT NULL,
  assigned_by UUID,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id,programme_id,user_id),
  FOREIGN KEY (organization_id,programme_id) REFERENCES public.community_programmes(organization_id,id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.community_programme_enrolments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id() REFERENCES public.organizations(id) ON DELETE RESTRICT,
  programme_id UUID NOT NULL,
  beneficiary_id UUID NOT NULL,
  enrolled_on DATE NOT NULL DEFAULT CURRENT_DATE,
  enrolled_by UUID,
  eligibility_assessment TEXT,
  approval_status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('not_required','pending','approved','rejected')),
  participation_status VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (participation_status IN ('active','paused','completed','exited','withdrawn')),
  exited_on DATE,
  exit_reason TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (organization_id,programme_id) REFERENCES public.community_programmes(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,beneficiary_id) REFERENCES public.community_beneficiaries(organization_id,id) ON DELETE RESTRICT,
  CHECK (exited_on IS NULL OR exited_on >= enrolled_on)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_community_programme_current_enrolment
  ON public.community_programme_enrolments (organization_id,programme_id,beneficiary_id)
  WHERE participation_status IN ('active','paused');

CREATE TABLE IF NOT EXISTS public.community_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id() REFERENCES public.organizations(id) ON DELETE RESTRICT,
  project_reference VARCHAR(40) NOT NULL,
  programme_id UUID,
  name VARCHAR(180) NOT NULL,
  description TEXT,
  objectives TEXT,
  location TEXT,
  starts_on DATE,
  ends_on DATE,
  responsible_officer_id UUID,
  budget_amount NUMERIC(18,2) CHECK (budget_amount IS NULL OR budget_amount >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'UGX',
  funding_source VARCHAR(180),
  target_beneficiaries INTEGER CHECK (target_beneficiaries IS NULL OR target_beneficiaries >= 0),
  deliverables TEXT,
  expected_outcomes TEXT,
  actual_outcomes TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'planned' CHECK (status IN ('draft','planned','active','paused','completed','cancelled','archived')),
  notes TEXT,
  created_by UUID,
  updated_by UUID,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,project_reference),
  FOREIGN KEY (organization_id,programme_id) REFERENCES public.community_programmes(organization_id,id) ON DELETE RESTRICT,
  CHECK (starts_on IS NULL OR ends_on IS NULL OR ends_on >= starts_on)
);

CREATE TABLE IF NOT EXISTS public.community_project_team (
  organization_id UUID NOT NULL DEFAULT public.current_organization_id() REFERENCES public.organizations(id) ON DELETE RESTRICT,
  project_id UUID NOT NULL,
  user_id UUID NOT NULL,
  assigned_by UUID,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id,project_id,user_id),
  FOREIGN KEY (organization_id,project_id) REFERENCES public.community_projects(organization_id,id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.community_project_beneficiaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id() REFERENCES public.organizations(id) ON DELETE RESTRICT,
  project_id UUID NOT NULL,
  beneficiary_id UUID NOT NULL,
  linked_on DATE NOT NULL DEFAULT CURRENT_DATE,
  linked_by UUID,
  participation_status VARCHAR(24) NOT NULL DEFAULT 'active'
    CHECK (participation_status IN ('active','paused','completed','exited','withdrawn')),
  exited_on DATE,
  exit_reason TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (organization_id,project_id) REFERENCES public.community_projects(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,beneficiary_id) REFERENCES public.community_beneficiaries(organization_id,id) ON DELETE RESTRICT,
  CHECK (exited_on IS NULL OR exited_on >= linked_on)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_community_project_current_beneficiary
  ON public.community_project_beneficiaries(organization_id,project_id,beneficiary_id)
  WHERE participation_status IN ('active','paused');

DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['community_programmes','community_programme_categories','community_programme_officers','community_programme_enrolments','community_projects','community_project_team','community_project_beneficiaries'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname='organization_isolation') THEN
      EXECUTE format('CREATE POLICY organization_isolation ON public.%I USING (organization_id=public.current_organization_id()) WITH CHECK (organization_id=public.current_organization_id())',t);
    END IF;
    EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO xhaira_runtime',t);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS community_programmes_manager_same_org ON public.community_programmes;
CREATE TRIGGER community_programmes_manager_same_org BEFORE INSERT OR UPDATE OF manager_user_id ON public.community_programmes FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('manager_user_id','public','users','id');
DROP TRIGGER IF EXISTS community_programmes_created_by_same_org ON public.community_programmes;
CREATE TRIGGER community_programmes_created_by_same_org BEFORE INSERT OR UPDATE OF created_by ON public.community_programmes FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('created_by','public','users','id');
DROP TRIGGER IF EXISTS community_programmes_updated_by_same_org ON public.community_programmes;
CREATE TRIGGER community_programmes_updated_by_same_org BEFORE INSERT OR UPDATE OF updated_by ON public.community_programmes FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('updated_by','public','users','id');
DROP TRIGGER IF EXISTS community_programme_enrolments_enrolled_by_same_org ON public.community_programme_enrolments;
CREATE TRIGGER community_programme_enrolments_enrolled_by_same_org BEFORE INSERT OR UPDATE OF enrolled_by ON public.community_programme_enrolments FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('enrolled_by','public','users','id');
DROP TRIGGER IF EXISTS community_programme_officers_user_same_org ON public.community_programme_officers;
CREATE TRIGGER community_programme_officers_user_same_org BEFORE INSERT OR UPDATE OF user_id ON public.community_programme_officers FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('user_id','public','users','id');
DROP TRIGGER IF EXISTS community_programme_officers_assigned_by_same_org ON public.community_programme_officers;
CREATE TRIGGER community_programme_officers_assigned_by_same_org BEFORE INSERT OR UPDATE OF assigned_by ON public.community_programme_officers FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('assigned_by','public','users','id');
DROP TRIGGER IF EXISTS community_projects_responsible_officer_same_org ON public.community_projects;
CREATE TRIGGER community_projects_responsible_officer_same_org BEFORE INSERT OR UPDATE OF responsible_officer_id ON public.community_projects FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('responsible_officer_id','public','users','id');
DROP TRIGGER IF EXISTS community_projects_created_by_same_org ON public.community_projects;
CREATE TRIGGER community_projects_created_by_same_org BEFORE INSERT OR UPDATE OF created_by ON public.community_projects FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('created_by','public','users','id');
DROP TRIGGER IF EXISTS community_projects_updated_by_same_org ON public.community_projects;
CREATE TRIGGER community_projects_updated_by_same_org BEFORE INSERT OR UPDATE OF updated_by ON public.community_projects FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('updated_by','public','users','id');
DROP TRIGGER IF EXISTS community_project_team_user_same_org ON public.community_project_team;
CREATE TRIGGER community_project_team_user_same_org BEFORE INSERT OR UPDATE OF user_id ON public.community_project_team FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('user_id','public','users','id');
DROP TRIGGER IF EXISTS community_project_team_assigned_by_same_org ON public.community_project_team;
CREATE TRIGGER community_project_team_assigned_by_same_org BEFORE INSERT OR UPDATE OF assigned_by ON public.community_project_team FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('assigned_by','public','users','id');
DROP TRIGGER IF EXISTS community_project_beneficiaries_linked_by_same_org ON public.community_project_beneficiaries;
CREATE TRIGGER community_project_beneficiaries_linked_by_same_org BEFORE INSERT OR UPDATE OF linked_by ON public.community_project_beneficiaries FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('linked_by','public','users','id');

CREATE INDEX IF NOT EXISTS idx_community_programmes_status ON public.community_programmes(organization_id,status,starts_on) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_community_projects_programme ON public.community_projects(organization_id,programme_id,status) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_community_programme_enrolments_beneficiary ON public.community_programme_enrolments(organization_id,beneficiary_id,enrolled_on DESC);
CREATE INDEX IF NOT EXISTS idx_community_project_beneficiaries_project ON public.community_project_beneficiaries(organization_id,project_id,linked_on DESC);
CREATE INDEX IF NOT EXISTS idx_community_project_beneficiaries_beneficiary ON public.community_project_beneficiaries(organization_id,beneficiary_id,linked_on DESC);

-- Allow the generic private document store to attach evidence to programmes and projects.
ALTER TABLE public.community_documents ADD COLUMN IF NOT EXISTS programme_id UUID;
ALTER TABLE public.community_documents ADD COLUMN IF NOT EXISTS project_id UUID;
ALTER TABLE public.community_documents DROP CONSTRAINT IF EXISTS community_documents_context_type_check;
ALTER TABLE public.community_documents DROP CONSTRAINT IF EXISTS community_documents_one_context_check;
ALTER TABLE public.community_documents DROP CONSTRAINT IF EXISTS community_documents_check;
ALTER TABLE public.community_documents ADD CONSTRAINT community_documents_one_context_check CHECK (
  (context_type='beneficiary' AND beneficiary_id IS NOT NULL AND relative_id IS NULL AND household_id IS NULL AND programme_id IS NULL AND project_id IS NULL) OR
  (context_type='relative' AND beneficiary_id IS NULL AND relative_id IS NOT NULL AND household_id IS NULL AND programme_id IS NULL AND project_id IS NULL) OR
  (context_type='household' AND beneficiary_id IS NULL AND relative_id IS NULL AND household_id IS NOT NULL AND programme_id IS NULL AND project_id IS NULL) OR
  (context_type='programme' AND beneficiary_id IS NULL AND relative_id IS NULL AND household_id IS NULL AND programme_id IS NOT NULL AND project_id IS NULL) OR
  (context_type='project' AND beneficiary_id IS NULL AND relative_id IS NULL AND household_id IS NULL AND programme_id IS NULL AND project_id IS NOT NULL)
);
ALTER TABLE public.community_documents ADD CONSTRAINT community_documents_context_type_check CHECK (context_type IN ('beneficiary','relative','household','programme','project'));
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.community_documents'::regclass
       AND conname = 'community_documents_programme_same_org_fkey'
  ) THEN
    ALTER TABLE public.community_documents
      ADD CONSTRAINT community_documents_programme_same_org_fkey
      FOREIGN KEY (organization_id, programme_id)
      REFERENCES public.community_programmes(organization_id, id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.community_documents'::regclass
       AND conname = 'community_documents_project_same_org_fkey'
  ) THEN
    ALTER TABLE public.community_documents
      ADD CONSTRAINT community_documents_project_same_org_fkey
      FOREIGN KEY (organization_id, project_id)
      REFERENCES public.community_projects(organization_id, id)
      ON DELETE RESTRICT;
  END IF;
END;
$$;
CREATE INDEX IF NOT EXISTS idx_community_documents_programme ON public.community_documents(organization_id,programme_id,uploaded_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_community_documents_project ON public.community_documents(organization_id,project_id,uploaded_at DESC) WHERE archived_at IS NULL;

INSERT INTO public.permissions(module,action,description,name) VALUES
 ('community_programmes','view','View organization programmes','community_programmes_view'),
 ('community_programmes','create','Create organization programmes','community_programmes_create'),
 ('community_programmes','update','Edit organization programmes','community_programmes_update'),
 ('community_programmes','enrol','Enrol beneficiaries and manage programme participation','community_programmes_enrol'),
 ('community_projects','view','View organization projects','community_projects_view'),
 ('community_projects','create','Create organization projects','community_projects_create'),
 ('community_projects','update','Edit organization projects','community_projects_update'),
 ('community_projects','enrol','Manage beneficiary participation in projects','community_projects_enrol')
ON CONFLICT(module,action) DO UPDATE SET description=EXCLUDED.description;

INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id,np.id,rp.organization_id FROM public.role_permissions rp
JOIN public.permissions source ON source.id=rp.permission_id
JOIN public.permissions np ON np.module='community_programmes' AND np.action=CASE source.action WHEN 'view' THEN 'view' WHEN 'create' THEN 'create' WHEN 'update' THEN 'update' END
WHERE source.module='beneficiaries' AND source.action IN ('view','create','update') ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id,np.id,rp.organization_id FROM public.role_permissions rp
JOIN public.permissions source ON source.id=rp.permission_id
JOIN public.permissions np ON np.module='community_projects' AND np.action='enrol'
WHERE source.module='beneficiaries' AND source.action='update' ON CONFLICT DO NOTHING;
INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id,np.id,rp.organization_id FROM public.role_permissions rp
JOIN public.permissions source ON source.id=rp.permission_id
JOIN public.permissions np ON np.module='community_projects' AND np.action=CASE source.action WHEN 'view' THEN 'view' WHEN 'create' THEN 'create' WHEN 'update' THEN 'update' END
WHERE source.module='beneficiaries' AND source.action IN ('view','create','update') ON CONFLICT DO NOTHING;
INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id,np.id,rp.organization_id FROM public.role_permissions rp
JOIN public.permissions source ON source.id=rp.permission_id
JOIN public.permissions np ON np.module='community_programmes' AND np.action='enrol'
WHERE source.module='beneficiaries' AND source.action='update' ON CONFLICT DO NOTHING;

COMMIT;
