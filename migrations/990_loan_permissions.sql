-- Add loan-specific RBAC permissions and preserve existing finance-role access.
-- Loan APIs and navigation use loans.view / loans.manage after this migration.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.permissions') IS NULL
     OR to_regclass('public.roles') IS NULL
     OR to_regclass('public.role_permissions') IS NULL THEN
    RAISE EXCEPTION 'Apply the RBAC schema before 990_loan_permissions.sql';
  END IF;
END;
$$;

INSERT INTO public.permissions (module, action, description, name)
VALUES
  ('loans', 'view', 'View loan applications and loan records', 'loans_view'),
  ('loans', 'manage', 'Create, approve, disburse, reject, and manage loans', 'loans_manage')
ON CONFLICT (module, action) DO UPDATE
  SET description = EXCLUDED.description,
      name = COALESCE(public.permissions.name, EXCLUDED.name);

-- Preserve current access for roles that already have the corresponding
-- finance permission. Loan-specific permissions can then be assigned separately.
INSERT INTO public.role_permissions (role_id, permission_id, organization_id)
SELECT rp.role_id, loan_permission.id, rp.organization_id
  FROM public.role_permissions rp
  JOIN public.permissions existing_permission
    ON existing_permission.id = rp.permission_id
  JOIN public.permissions loan_permission
    ON loan_permission.module = 'loans'
   AND loan_permission.action = CASE existing_permission.action
     WHEN 'view' THEN 'view'
     WHEN 'manage' THEN 'manage'
   END
 WHERE existing_permission.module = 'finance'
   AND existing_permission.action IN ('view', 'manage')
ON CONFLICT DO NOTHING;

COMMIT;