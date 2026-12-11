BEGIN;

DO $$
BEGIN
  IF to_regclass('public.community_beneficiaries') IS NULL
     OR to_regclass('public.community_programmes') IS NULL
     OR to_regclass('public.community_projects') IS NULL
     OR to_regclass('public.community_audit_events') IS NULL
     OR to_regprocedure('public.current_organization_id()') IS NULL
     OR to_regprocedure('public.enforce_same_organization_reference()') IS NULL THEN
    RAISE EXCEPTION 'Apply community registry and programme migrations before 997_community_assistance_accountability.sql';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.community_assistance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  assistance_number VARCHAR(40) NOT NULL,
  beneficiary_id UUID NOT NULL,
  programme_id UUID,
  project_id UUID,
  title VARCHAR(180) NOT NULL,
  assistance_type VARCHAR(20) NOT NULL CHECK (assistance_type IN ('cash','goods','service')),
  description TEXT,
  requested_amount NUMERIC(18,2) NOT NULL CHECK (requested_amount > 0),
  approved_amount NUMERIC(18,2) CHECK (approved_amount IS NULL OR (approved_amount >= 0 AND approved_amount <= requested_amount)),
  currency CHAR(3) NOT NULL DEFAULT 'UGX',
  status VARCHAR(24) NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','under_review','approved','partially_disbursed','disbursed','rejected','cancelled')),
  requested_on DATE NOT NULL DEFAULT CURRENT_DATE,
  requested_by UUID NOT NULL,
  decided_by UUID,
  decided_at TIMESTAMPTZ,
  decision_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,assistance_number),
  FOREIGN KEY (organization_id,beneficiary_id)
    REFERENCES public.community_beneficiaries(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,programme_id)
    REFERENCES public.community_programmes(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,project_id)
    REFERENCES public.community_projects(organization_id,id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.community_assistance_disbursements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  assistance_id UUID NOT NULL,
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  delivered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivery_method VARCHAR(24) NOT NULL DEFAULT 'other'
    CHECK (delivery_method IN ('cash','mobile_money','bank','goods','service','voucher','other')),
  recipient_name VARCHAR(180),
  external_reference VARCHAR(120),
  notes TEXT,
  delivered_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,assistance_id)
    REFERENCES public.community_assistance(organization_id,id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_community_assistance_beneficiary
  ON public.community_assistance(organization_id,beneficiary_id,requested_on DESC);
CREATE INDEX IF NOT EXISTS idx_community_assistance_status
  ON public.community_assistance(organization_id,status,requested_on DESC);
CREATE INDEX IF NOT EXISTS idx_community_assistance_disbursements_parent
  ON public.community_assistance_disbursements(organization_id,assistance_id,delivered_at DESC);

ALTER TABLE public.community_assistance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_assistance FORCE ROW LEVEL SECURITY;
ALTER TABLE public.community_assistance_disbursements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_assistance_disbursements FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_assistance' AND policyname='organization_isolation') THEN
    CREATE POLICY organization_isolation ON public.community_assistance
      USING (organization_id=public.current_organization_id())
      WITH CHECK (organization_id=public.current_organization_id());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='community_assistance_disbursements' AND policyname='organization_isolation') THEN
    CREATE POLICY organization_isolation ON public.community_assistance_disbursements
      USING (organization_id=public.current_organization_id())
      WITH CHECK (organization_id=public.current_organization_id());
  END IF;
END;
$$;

GRANT SELECT,INSERT,UPDATE,DELETE ON public.community_assistance TO xhaira_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.community_assistance_disbursements TO xhaira_runtime;

DROP TRIGGER IF EXISTS community_assistance_requested_by_same_org ON public.community_assistance;
CREATE TRIGGER community_assistance_requested_by_same_org BEFORE INSERT OR UPDATE OF requested_by ON public.community_assistance
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('requested_by','public','users','id');
DROP TRIGGER IF EXISTS community_assistance_decided_by_same_org ON public.community_assistance;
CREATE TRIGGER community_assistance_decided_by_same_org BEFORE INSERT OR UPDATE OF decided_by ON public.community_assistance
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('decided_by','public','users','id');
DROP TRIGGER IF EXISTS community_assistance_delivered_by_same_org ON public.community_assistance_disbursements;
CREATE TRIGGER community_assistance_delivered_by_same_org BEFORE INSERT OR UPDATE OF delivered_by ON public.community_assistance_disbursements
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('delivered_by','public','users','id');

INSERT INTO public.permissions(module,action,description,name) VALUES
  ('community_assistance','view','View assistance requests, approvals and delivery totals','community_assistance_view'),
  ('community_assistance','create','Record beneficiary assistance requests','community_assistance_create'),
  ('community_assistance','approve','Approve or reject assistance requests','community_assistance_approve'),
  ('community_assistance','disburse','Record assistance delivery and partial disbursements','community_assistance_disburse')
ON CONFLICT(module,action) DO UPDATE SET description=EXCLUDED.description;

-- Keep the assistance register aligned with each organization's beneficiary access.
INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id, target.id, rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions source ON source.id=rp.permission_id AND source.module='beneficiaries'
  JOIN public.permissions target ON target.module='community_assistance'
    AND target.action=CASE source.action
      WHEN 'view' THEN 'view'
      WHEN 'create' THEN 'create'
      WHEN 'update' THEN 'approve'
    END
 WHERE source.action IN ('view','create','update')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions(role_id,permission_id,organization_id)
SELECT rp.role_id, target.id, rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions source ON source.id=rp.permission_id
  JOIN public.permissions target ON target.module='community_assistance' AND target.action='disburse'
 WHERE source.module='beneficiaries' AND source.action='update'
ON CONFLICT DO NOTHING;

COMMIT;
