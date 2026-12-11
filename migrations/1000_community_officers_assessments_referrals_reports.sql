BEGIN;

DO $$
BEGIN
  IF to_regclass('public.community_beneficiaries') IS NULL
     OR to_regclass('public.community_cases') IS NULL
     OR to_regclass('public.community_audit_events') IS NULL
     OR to_regprocedure('public.current_organization_id()') IS NULL
     OR to_regprocedure('public.enforce_same_organization_reference()') IS NULL THEN
    RAISE EXCEPTION 'Apply migrations 993 and 999 before 1000_community_officers_assessments_referrals_reports.sql';
  END IF;
END;
$$;

-- Seed defaults as a migration task so read-only GET endpoints never need INSERT privileges.
INSERT INTO public.community_beneficiary_categories(organization_id,name)
SELECT o.id,defaults.name
FROM public.organizations o
CROSS JOIN (VALUES
 ('Children'),('Orphans'),('Vulnerable children'),('Needy individuals'),('Elderly people'),
 ('Widows'),('Single parents'),('People with disabilities'),('Unemployed youth'),
 ('Vulnerable women'),('Vulnerable households'),('Farmers'),('Refugees or displaced persons'),('Other')
) AS defaults(name)
ON CONFLICT(organization_id,name) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.community_assessment_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id() REFERENCES public.organizations(id) ON DELETE RESTRICT,
  template_code VARCHAR(40) NOT NULL,
  name VARCHAR(180) NOT NULL,
  description TEXT,
  fields JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(fields)='array'),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID NOT NULL,
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(organization_id,id), UNIQUE(organization_id,template_code),
  CHECK(jsonb_array_length(fields) BETWEEN 1 AND 100)
);

CREATE TABLE IF NOT EXISTS public.community_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id() REFERENCES public.organizations(id) ON DELETE RESTRICT,
  assessment_number VARCHAR(40) NOT NULL,
  beneficiary_id UUID NOT NULL,
  template_id UUID NOT NULL,
  template_fields JSONB NOT NULL CHECK(jsonb_typeof(template_fields)='array'),
  assessed_on DATE NOT NULL DEFAULT CURRENT_DATE,
  status VARCHAR(16) NOT NULL DEFAULT 'completed' CHECK(status IN ('draft','completed','follow_up_required')),
  responses JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(responses)='object'),
  summary TEXT,
  assessed_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(organization_id,id), UNIQUE(organization_id,assessment_number),
  FOREIGN KEY(organization_id,beneficiary_id) REFERENCES public.community_beneficiaries(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,template_id) REFERENCES public.community_assessment_templates(organization_id,id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.community_referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id() REFERENCES public.organizations(id) ON DELETE RESTRICT,
  referral_number VARCHAR(40) NOT NULL,
  beneficiary_id UUID NOT NULL,
  case_id UUID,
  referral_type VARCHAR(32) NOT NULL DEFAULT 'other' CHECK(referral_type IN ('health','education','protection','legal','shelter','livelihood','other')),
  receiving_organization VARCHAR(180) NOT NULL,
  receiving_contact VARCHAR(180),
  contact_phone VARCHAR(40),
  reason TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','in_service','completed','declined','cancelled')),
  referred_on DATE NOT NULL DEFAULT CURRENT_DATE,
  follow_up_on DATE,
  outcome_summary TEXT,
  created_by UUID NOT NULL,
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(organization_id,id), UNIQUE(organization_id,referral_number),
  FOREIGN KEY(organization_id,beneficiary_id) REFERENCES public.community_beneficiaries(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,case_id) REFERENCES public.community_cases(organization_id,id) ON DELETE RESTRICT,
  CHECK(follow_up_on IS NULL OR follow_up_on>=referred_on)
);

CREATE INDEX IF NOT EXISTS idx_community_assessment_templates_active ON public.community_assessment_templates(organization_id,is_active,name);
CREATE INDEX IF NOT EXISTS idx_community_assessments_beneficiary ON public.community_assessments(organization_id,beneficiary_id,assessed_on DESC);
CREATE INDEX IF NOT EXISTS idx_community_referrals_beneficiary ON public.community_referrals(organization_id,beneficiary_id,referred_on DESC);
CREATE INDEX IF NOT EXISTS idx_community_referrals_followup ON public.community_referrals(organization_id,status,follow_up_on) WHERE status NOT IN ('completed','declined','cancelled');

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['community_assessment_templates','community_assessments','community_referrals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
    IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname='organization_isolation') THEN
      EXECUTE format('CREATE POLICY organization_isolation ON public.%I USING (organization_id=public.current_organization_id()) WITH CHECK (organization_id=public.current_organization_id())',t);
    END IF;
    EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO xhaira_runtime',t);
  END LOOP;
END;
$$;

DROP TRIGGER IF EXISTS community_assessment_templates_creator_same_org ON public.community_assessment_templates;
CREATE TRIGGER community_assessment_templates_creator_same_org BEFORE INSERT OR UPDATE OF created_by ON public.community_assessment_templates
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('created_by','public','users','id');
DROP TRIGGER IF EXISTS community_assessment_templates_editor_same_org ON public.community_assessment_templates;
CREATE TRIGGER community_assessment_templates_editor_same_org BEFORE INSERT OR UPDATE OF updated_by ON public.community_assessment_templates
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('updated_by','public','users','id');
DROP TRIGGER IF EXISTS community_assessments_assessor_same_org ON public.community_assessments;
CREATE TRIGGER community_assessments_assessor_same_org BEFORE INSERT OR UPDATE OF assessed_by ON public.community_assessments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('assessed_by','public','users','id');
DROP TRIGGER IF EXISTS community_referrals_creator_same_org ON public.community_referrals;
CREATE TRIGGER community_referrals_creator_same_org BEFORE INSERT OR UPDATE OF created_by ON public.community_referrals
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('created_by','public','users','id');
DROP TRIGGER IF EXISTS community_referrals_editor_same_org ON public.community_referrals;
CREATE TRIGGER community_referrals_editor_same_org BEFORE INSERT OR UPDATE OF updated_by ON public.community_referrals
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('updated_by','public','users','id');

INSERT INTO public.permissions(module,action,description,name) VALUES
 ('community_officers','view','View community officer assignments and caseloads','community_officers_view'),
 ('community_officers','assign','Assign beneficiaries to community officers','community_officers_assign'),
 ('community_assessments','view','View beneficiary assessments','community_assessments_view'),
 ('community_assessments','create','Complete beneficiary assessments','community_assessments_create'),
 ('community_assessments','templates_manage','Create and manage assessment templates','community_assessments_templates_manage'),
 ('community_referrals','view','View and follow beneficiary referrals','community_referrals_view'),
 ('community_referrals','create','Refer beneficiaries to external services','community_referrals_create'),
 ('community_referrals','update','Update referral status and outcomes','community_referrals_update'),
 ('community_reports','view','View organization community performance reports','community_reports_view')
ON CONFLICT(module,action) DO UPDATE SET description=EXCLUDED.description;

INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id,target.id,rp.organization_id
FROM public.role_permissions rp
JOIN public.permissions src ON src.id=rp.permission_id AND src.module='beneficiaries'
JOIN public.permissions target ON target.module='community_assessments'
 AND target.action=CASE src.action WHEN 'view' THEN 'view' WHEN 'create' THEN 'create' END
WHERE src.action IN ('view','create')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id,target.id,rp.organization_id
FROM public.role_permissions rp
JOIN public.permissions src ON src.id=rp.permission_id AND src.module='beneficiaries'
JOIN public.permissions target ON target.module='community_referrals'
 AND target.action=CASE src.action WHEN 'view' THEN 'view' WHEN 'create' THEN 'create' WHEN 'update' THEN 'update' END
WHERE src.action IN ('view','create','update')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id,target.id,rp.organization_id
FROM public.role_permissions rp
JOIN public.permissions src ON src.id=rp.permission_id AND src.module='beneficiaries' AND src.action='view'
JOIN public.permissions target ON target.module IN ('community_officers','community_reports') AND target.action='view'
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id,target.id,rp.organization_id
FROM public.role_permissions rp
JOIN public.permissions src ON src.id=rp.permission_id AND src.module='beneficiaries' AND src.action='update'
JOIN public.permissions target ON target.module='community_officers' AND target.action='assign'
ON CONFLICT DO NOTHING;

COMMIT;
