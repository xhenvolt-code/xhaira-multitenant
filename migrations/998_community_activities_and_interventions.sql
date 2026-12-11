BEGIN;

DO $$
BEGIN
  IF to_regclass('public.community_beneficiaries') IS NULL
     OR to_regclass('public.community_programmes') IS NULL
     OR to_regclass('public.community_projects') IS NULL
     OR to_regclass('public.community_audit_events') IS NULL
     OR to_regprocedure('public.current_organization_id()') IS NULL
     OR to_regprocedure('public.enforce_same_organization_reference()') IS NULL THEN
    RAISE EXCEPTION 'Apply community registry and programme migrations before 998_community_activities_and_interventions.sql';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.community_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  activity_number VARCHAR(40) NOT NULL,
  programme_id UUID,
  project_id UUID,
  title VARCHAR(180) NOT NULL,
  activity_type VARCHAR(24) NOT NULL
    CHECK (activity_type IN ('home_visit','outreach','training','service','follow_up','meeting','other')),
  description TEXT,
  scheduled_on DATE NOT NULL DEFAULT CURRENT_DATE,
  starts_at TIME,
  ends_at TIME,
  location TEXT,
  status VARCHAR(16) NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','completed','cancelled')),
  outcome_summary TEXT,
  follow_up_required BOOLEAN NOT NULL DEFAULT FALSE,
  follow_up_on DATE,
  created_by UUID NOT NULL,
  updated_by UUID,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,activity_number),
  FOREIGN KEY (organization_id,programme_id)
    REFERENCES public.community_programmes(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,project_id)
    REFERENCES public.community_projects(organization_id,id) ON DELETE RESTRICT,
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at >= starts_at),
  CHECK (NOT follow_up_required OR follow_up_on IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.community_activity_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  activity_id UUID NOT NULL,
  beneficiary_id UUID NOT NULL,
  attendance_status VARCHAR(16) NOT NULL DEFAULT 'invited'
    CHECK (attendance_status IN ('invited','attended','absent','excused')),
  participant_notes TEXT,
  recorded_by UUID NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,activity_id,beneficiary_id),
  FOREIGN KEY (organization_id,activity_id)
    REFERENCES public.community_activities(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,beneficiary_id)
    REFERENCES public.community_beneficiaries(organization_id,id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_community_activities_schedule
  ON public.community_activities(organization_id,scheduled_on,status);
CREATE INDEX IF NOT EXISTS idx_community_activities_programme
  ON public.community_activities(organization_id,programme_id,scheduled_on DESC)
  WHERE programme_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_community_activity_participants_beneficiary
  ON public.community_activity_participants(organization_id,beneficiary_id,recorded_at DESC);

ALTER TABLE public.community_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_activities FORCE ROW LEVEL SECURITY;
ALTER TABLE public.community_activity_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_activity_participants FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_activities' AND policyname='organization_isolation') THEN
    CREATE POLICY organization_isolation ON public.community_activities
      USING (organization_id=public.current_organization_id())
      WITH CHECK (organization_id=public.current_organization_id());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_activity_participants' AND policyname='organization_isolation') THEN
    CREATE POLICY organization_isolation ON public.community_activity_participants
      USING (organization_id=public.current_organization_id())
      WITH CHECK (organization_id=public.current_organization_id());
  END IF;
END;
$$;

GRANT SELECT,INSERT,UPDATE,DELETE ON public.community_activities TO xhaira_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.community_activity_participants TO xhaira_runtime;

DROP TRIGGER IF EXISTS community_activities_created_by_same_org ON public.community_activities;
CREATE TRIGGER community_activities_created_by_same_org BEFORE INSERT OR UPDATE OF created_by ON public.community_activities
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('created_by','public','users','id');
DROP TRIGGER IF EXISTS community_activities_updated_by_same_org ON public.community_activities;
CREATE TRIGGER community_activities_updated_by_same_org BEFORE INSERT OR UPDATE OF updated_by ON public.community_activities
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('updated_by','public','users','id');
DROP TRIGGER IF EXISTS community_activity_participants_recorded_by_same_org ON public.community_activity_participants;
CREATE TRIGGER community_activity_participants_recorded_by_same_org BEFORE INSERT OR UPDATE OF recorded_by ON public.community_activity_participants
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('recorded_by','public','users','id');

INSERT INTO public.permissions(module,action,description,name) VALUES
  ('community_activities','view','View community visits, outreach and intervention records','community_activities_view'),
  ('community_activities','create','Schedule and record community activities','community_activities_create'),
  ('community_activities','update','Edit activity details, outcomes and follow-ups','community_activities_update'),
  ('community_activities','participants_manage','Manage beneficiary attendance and activity participation','community_activities_participants_manage')
ON CONFLICT(module,action) DO UPDATE SET description=EXCLUDED.description;

INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id,target.id,rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions source ON source.id=rp.permission_id AND source.module='beneficiaries'
  JOIN public.permissions target ON target.module='community_activities'
   AND target.action=CASE source.action
     WHEN 'view' THEN 'view'
     WHEN 'create' THEN 'create'
     WHEN 'update' THEN 'update'
   END
 WHERE source.action IN ('view','create','update')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id,target.id,rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions source ON source.id=rp.permission_id
  JOIN public.permissions target ON target.module='community_activities' AND target.action='participants_manage'
 WHERE source.module='beneficiaries' AND source.action IN ('create','update')
ON CONFLICT DO NOTHING;

COMMIT;
