BEGIN;

DO $$
BEGIN
  IF to_regclass('public.community_beneficiaries') IS NULL
     OR to_regclass('public.community_audit_events') IS NULL
     OR to_regprocedure('public.current_organization_id()') IS NULL
     OR to_regprocedure('public.enforce_same_organization_reference()') IS NULL THEN
    RAISE EXCEPTION 'Apply community registry migrations before 999_community_case_management.sql';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.community_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  case_number VARCHAR(40) NOT NULL,
  beneficiary_id UUID NOT NULL,
  title VARCHAR(180) NOT NULL,
  case_type VARCHAR(32) NOT NULL DEFAULT 'other'
    CHECK (case_type IN ('child_protection','education','health','livelihood','housing','safeguarding','other')),
  priority VARCHAR(16) NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low','normal','high','urgent')),
  status VARCHAR(16) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','on_hold','closed')),
  opened_on DATE NOT NULL DEFAULT CURRENT_DATE,
  next_review_on DATE,
  assigned_to_user_id UUID,
  opened_by_user_id UUID NOT NULL,
  closure_summary TEXT,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,case_number),
  FOREIGN KEY (organization_id,beneficiary_id)
    REFERENCES public.community_beneficiaries(organization_id,id) ON DELETE RESTRICT,
  CHECK (next_review_on IS NULL OR next_review_on >= opened_on),
  CHECK ((status='closed' AND closed_at IS NOT NULL) OR (status<>'closed' AND closed_at IS NULL))
);

-- Case notes are held separately because they can contain confidential information.
CREATE TABLE IF NOT EXISTS public.community_case_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  case_id UUID NOT NULL,
  note_type VARCHAR(24) NOT NULL DEFAULT 'case_note'
    CHECK (note_type IN ('case_note','review','contact','decision')),
  note TEXT NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,case_id)
    REFERENCES public.community_cases(organization_id,id) ON DELETE CASCADE,
  CHECK (length(btrim(note)) BETWEEN 1 AND 12000)
);

CREATE INDEX IF NOT EXISTS idx_community_cases_beneficiary
  ON public.community_cases(organization_id,beneficiary_id,opened_on DESC);
CREATE INDEX IF NOT EXISTS idx_community_cases_assignment
  ON public.community_cases(organization_id,assigned_to_user_id,status,next_review_on);
CREATE INDEX IF NOT EXISTS idx_community_case_notes_case
  ON public.community_case_notes(organization_id,case_id,created_at DESC);

ALTER TABLE public.community_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_cases FORCE ROW LEVEL SECURITY;
ALTER TABLE public.community_case_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_case_notes FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_cases' AND policyname='organization_isolation') THEN
    CREATE POLICY organization_isolation ON public.community_cases
      USING (organization_id=public.current_organization_id())
      WITH CHECK (organization_id=public.current_organization_id());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_case_notes' AND policyname='organization_isolation') THEN
    CREATE POLICY organization_isolation ON public.community_case_notes
      USING (organization_id=public.current_organization_id())
      WITH CHECK (organization_id=public.current_organization_id());
  END IF;
END;
$$;

GRANT SELECT,INSERT,UPDATE,DELETE ON public.community_cases TO xhaira_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.community_case_notes TO xhaira_runtime;

DROP TRIGGER IF EXISTS community_cases_assignee_same_org ON public.community_cases;
CREATE TRIGGER community_cases_assignee_same_org BEFORE INSERT OR UPDATE OF assigned_to_user_id ON public.community_cases
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('assigned_to_user_id','public','users','id');
DROP TRIGGER IF EXISTS community_cases_opener_same_org ON public.community_cases;
CREATE TRIGGER community_cases_opener_same_org BEFORE INSERT OR UPDATE OF opened_by_user_id ON public.community_cases
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('opened_by_user_id','public','users','id');
DROP TRIGGER IF EXISTS community_case_notes_author_same_org ON public.community_case_notes;
CREATE TRIGGER community_case_notes_author_same_org BEFORE INSERT OR UPDATE OF created_by ON public.community_case_notes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('created_by','public','users','id');

INSERT INTO public.permissions(module,action,description,name) VALUES
  ('community_cases','view','View case registers and case status','community_cases_view'),
  ('community_cases','create','Open and assign beneficiary cases','community_cases_create'),
  ('community_cases','update','Update case assignment, priority and status','community_cases_update'),
  ('community_cases','notes_view','View confidential case notes','community_cases_notes_view'),
  ('community_cases','notes_manage','Write confidential case notes and reviews','community_cases_notes_manage')
ON CONFLICT(module,action) DO UPDATE SET description=EXCLUDED.description;

INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id,target.id,rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions source ON source.id=rp.permission_id AND source.module='beneficiaries'
  JOIN public.permissions target ON target.module='community_cases'
   AND target.action=CASE source.action WHEN 'view' THEN 'view' WHEN 'create' THEN 'create' WHEN 'update' THEN 'update' END
 WHERE source.action IN ('view','create','update')
ON CONFLICT DO NOTHING;

COMMIT;
