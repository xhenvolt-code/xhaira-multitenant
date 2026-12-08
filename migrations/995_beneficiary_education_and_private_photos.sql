BEGIN;

DO $$
BEGIN
  IF to_regclass('public.community_beneficiaries') IS NULL
     OR to_regclass('public.community_households') IS NULL
     OR to_regclass('public.community_household_members') IS NULL
     OR to_regprocedure('public.current_organization_id()') IS NULL
     OR to_regprocedure('public.enforce_same_organization_reference()') IS NULL THEN
    RAISE EXCEPTION 'Apply the community beneficiary registry and organization-context migrations before 995_beneficiary_education_and_private_photos.sql';
  END IF;
END;
$$;

ALTER TABLE public.community_beneficiaries
  ADD COLUMN IF NOT EXISTS education_status VARCHAR(20) NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS school_name VARCHAR(240),
  ADD COLUMN IF NOT EXISTS school_class VARCHAR(120),
  ADD COLUMN IF NOT EXISTS photo_public_id TEXT,
  ADD COLUMN IF NOT EXISTS photo_cloudinary_account VARCHAR(160),
  ADD COLUMN IF NOT EXISTS photo_format VARCHAR(12),
  ADD COLUMN IF NOT EXISTS photo_uploaded_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'community_beneficiaries_education_status_check') THEN
    ALTER TABLE public.community_beneficiaries
      ADD CONSTRAINT community_beneficiaries_education_status_check
      CHECK (education_status IN ('enrolled', 'not_enrolled', 'unknown', 'not_applicable'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'community_beneficiaries_school_status_check') THEN
    ALTER TABLE public.community_beneficiaries
      ADD CONSTRAINT community_beneficiaries_school_status_check
      CHECK (
        (education_status = 'enrolled' AND school_name IS NOT NULL AND BTRIM(school_name) <> '') OR
        (education_status <> 'enrolled' AND school_name IS NULL AND school_class IS NULL)
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'community_beneficiaries_private_photo_metadata_check') THEN
    ALTER TABLE public.community_beneficiaries
      ADD CONSTRAINT community_beneficiaries_private_photo_metadata_check
      CHECK (
        (photo_public_id IS NULL AND photo_cloudinary_account IS NULL AND photo_format IS NULL AND photo_uploaded_at IS NULL) OR
        (photo_public_id IS NOT NULL AND photo_cloudinary_account IS NOT NULL AND photo_format IS NOT NULL AND photo_format IN ('jpg', 'png', 'webp') AND photo_uploaded_at IS NOT NULL)
      );
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.community_beneficiary_relatives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  beneficiary_id UUID NOT NULL,
  relative_name VARCHAR(240) NOT NULL,
  relationship VARCHAR(100) NOT NULL,
  phone VARCHAR(40),
  is_guardian BOOLEAN NOT NULL DEFAULT FALSE,
  photo_public_id TEXT,
  photo_cloudinary_account VARCHAR(160),
  photo_format VARCHAR(12),
  photo_uploaded_at TIMESTAMPTZ,
  photo_consent_status VARCHAR(20) NOT NULL DEFAULT 'not_recorded'
    CHECK (photo_consent_status IN ('not_recorded', 'consented', 'declined', 'withdrawn')),
  photo_consent_given_by VARCHAR(240),
  photo_consent_relationship VARCHAR(100),
  photo_consent_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID,
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, beneficiary_id)
    REFERENCES public.community_beneficiaries (organization_id, id) ON DELETE RESTRICT,
  CHECK (
    (photo_public_id IS NULL AND photo_cloudinary_account IS NULL AND photo_format IS NULL AND photo_uploaded_at IS NULL) OR
    (photo_public_id IS NOT NULL AND photo_cloudinary_account IS NOT NULL AND photo_format IS NOT NULL AND photo_format IN ('jpg', 'png', 'webp') AND photo_uploaded_at IS NOT NULL AND photo_consent_status = 'consented')
  ),
  CHECK (
    photo_consent_status <> 'consented' OR
    (photo_consent_given_by IS NOT NULL AND BTRIM(photo_consent_given_by) <> '' AND photo_consent_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_community_beneficiary_relatives_profile
  ON public.community_beneficiary_relatives (organization_id, beneficiary_id, is_active, created_at);

CREATE TABLE IF NOT EXISTS public.community_document_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  context_type VARCHAR(24) NOT NULL
    CHECK (context_type IN ('beneficiary', 'relative', 'household')),
  document_key VARCHAR(80) NOT NULL,
  label VARCHAR(160) NOT NULL,
  description TEXT,
  accepted_mime_types TEXT[] NOT NULL DEFAULT ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
  maximum_file_size_bytes INTEGER NOT NULL DEFAULT 10485760
    CHECK (maximum_file_size_bytes BETWEEN 1 AND 10485760),
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, context_type, document_key)
);

CREATE TABLE IF NOT EXISTS public.community_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE RESTRICT,
  context_type VARCHAR(24) NOT NULL
    CHECK (context_type IN ('beneficiary', 'relative', 'household')),
  document_type_id UUID NOT NULL,
  beneficiary_id UUID,
  relative_id UUID,
  household_id UUID,
  title VARCHAR(200),
  notes TEXT,
  original_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes BETWEEN 1 AND 10485760),
  cloudinary_account VARCHAR(160) NOT NULL,
  cloudinary_public_id TEXT NOT NULL,
  resource_type VARCHAR(12) NOT NULL CHECK (resource_type IN ('image', 'raw')),
  format VARCHAR(20) NOT NULL,
  uploaded_by UUID,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_at TIMESTAMPTZ,
  UNIQUE (organization_id, id),
  UNIQUE (cloudinary_account, cloudinary_public_id),
  FOREIGN KEY (organization_id, document_type_id)
    REFERENCES public.community_document_types (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, beneficiary_id)
    REFERENCES public.community_beneficiaries (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, relative_id)
    REFERENCES public.community_beneficiary_relatives (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, household_id)
    REFERENCES public.community_households (organization_id, id) ON DELETE RESTRICT,
  CHECK (
    (context_type = 'beneficiary' AND beneficiary_id IS NOT NULL AND relative_id IS NULL AND household_id IS NULL) OR
    (context_type = 'relative' AND beneficiary_id IS NULL AND relative_id IS NOT NULL AND household_id IS NULL) OR
    (context_type = 'household' AND beneficiary_id IS NULL AND relative_id IS NULL AND household_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_community_documents_beneficiary
  ON public.community_documents (organization_id, beneficiary_id, uploaded_at DESC)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_community_documents_relative
  ON public.community_documents (organization_id, relative_id, uploaded_at DESC)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_community_documents_household
  ON public.community_documents (organization_id, household_id, uploaded_at DESC)
  WHERE archived_at IS NULL;

ALTER TABLE public.community_beneficiary_relatives ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_beneficiary_relatives FORCE ROW LEVEL SECURITY;
ALTER TABLE public.community_document_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_document_types FORCE ROW LEVEL SECURITY;
ALTER TABLE public.community_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_documents FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'community_beneficiary_relatives'
       AND policyname = 'organization_isolation'
  ) THEN
    CREATE POLICY organization_isolation ON public.community_beneficiary_relatives
      USING (organization_id = public.current_organization_id())
      WITH CHECK (organization_id = public.current_organization_id());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'community_document_types' AND policyname = 'organization_isolation') THEN
    CREATE POLICY organization_isolation ON public.community_document_types
      USING (organization_id = public.current_organization_id())
      WITH CHECK (organization_id = public.current_organization_id());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'community_documents' AND policyname = 'organization_isolation') THEN
    CREATE POLICY organization_isolation ON public.community_documents
      USING (organization_id = public.current_organization_id())
      WITH CHECK (organization_id = public.current_organization_id());
  END IF;
END;
$$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.community_beneficiary_relatives TO xhaira_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.community_document_types TO xhaira_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.community_documents TO xhaira_runtime;

DROP TRIGGER IF EXISTS community_beneficiary_relatives_beneficiary_same_org ON public.community_beneficiary_relatives;
CREATE TRIGGER community_beneficiary_relatives_beneficiary_same_org
  BEFORE INSERT OR UPDATE OF beneficiary_id ON public.community_beneficiary_relatives
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('beneficiary_id', 'public', 'community_beneficiaries', 'id');
DROP TRIGGER IF EXISTS community_beneficiary_relatives_created_by_same_org ON public.community_beneficiary_relatives;
CREATE TRIGGER community_beneficiary_relatives_created_by_same_org
  BEFORE INSERT OR UPDATE OF created_by ON public.community_beneficiary_relatives
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('created_by', 'public', 'users', 'id');
DROP TRIGGER IF EXISTS community_beneficiary_relatives_updated_by_same_org ON public.community_beneficiary_relatives;
CREATE TRIGGER community_beneficiary_relatives_updated_by_same_org
  BEFORE INSERT OR UPDATE OF updated_by ON public.community_beneficiary_relatives
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('updated_by', 'public', 'users', 'id');
DROP TRIGGER IF EXISTS community_document_types_created_by_same_org ON public.community_document_types;
CREATE TRIGGER community_document_types_created_by_same_org
  BEFORE INSERT OR UPDATE OF created_by ON public.community_document_types
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('created_by', 'public', 'users', 'id');
DROP TRIGGER IF EXISTS community_documents_beneficiary_same_org ON public.community_documents;
CREATE TRIGGER community_documents_beneficiary_same_org
  BEFORE INSERT OR UPDATE OF beneficiary_id ON public.community_documents
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('beneficiary_id', 'public', 'community_beneficiaries', 'id');
DROP TRIGGER IF EXISTS community_documents_relative_same_org ON public.community_documents;
CREATE TRIGGER community_documents_relative_same_org
  BEFORE INSERT OR UPDATE OF relative_id ON public.community_documents
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('relative_id', 'public', 'community_beneficiary_relatives', 'id');
DROP TRIGGER IF EXISTS community_documents_household_same_org ON public.community_documents;
CREATE TRIGGER community_documents_household_same_org
  BEFORE INSERT OR UPDATE OF household_id ON public.community_documents
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('household_id', 'public', 'community_households', 'id');
DROP TRIGGER IF EXISTS community_documents_uploaded_by_same_org ON public.community_documents;
CREATE TRIGGER community_documents_uploaded_by_same_org
  BEFORE INSERT OR UPDATE OF uploaded_by ON public.community_documents
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization_reference('uploaded_by', 'public', 'users', 'id');

INSERT INTO public.permissions (module, action, description, name)
VALUES
  ('beneficiaries', 'media_manage', 'Upload and manage private beneficiary and relative photos', 'beneficiaries_media_manage'),
  ('community_documents', 'view', 'View authorized private community documents', 'community_documents_view'),
  ('community_documents', 'manage', 'Upload and manage private community documents', 'community_documents_manage')
ON CONFLICT (module, action) DO UPDATE SET description = EXCLUDED.description;

-- Let the existing beneficiary registration/edit roles manage profile photos.
-- Photo reads still require restricted profile access or this media permission.
INSERT INTO public.role_permissions (role_id, permission_id, organization_id)
SELECT rp.role_id, media_permission.id, rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions source_permission ON source_permission.id = rp.permission_id
  JOIN public.permissions media_permission
    ON media_permission.module = 'beneficiaries' AND media_permission.action = 'media_manage'
 WHERE source_permission.module = 'beneficiaries'
   AND source_permission.action IN ('create', 'update')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id, organization_id)
SELECT rp.role_id, document_permission.id, rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions source_permission ON source_permission.id = rp.permission_id
  JOIN public.permissions document_permission
    ON document_permission.module = 'community_documents'
   AND document_permission.action = CASE source_permission.action
     WHEN 'sensitive_view' THEN 'view'
     WHEN 'create' THEN 'manage'
     WHEN 'update' THEN 'manage'
   END
 WHERE source_permission.module = 'beneficiaries'
   AND source_permission.action IN ('sensitive_view', 'create', 'update')
ON CONFLICT DO NOTHING;

COMMIT;
