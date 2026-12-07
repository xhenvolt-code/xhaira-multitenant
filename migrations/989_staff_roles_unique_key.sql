-- Restore the unique key expected by staff role assignment endpoints.
-- Apply after 988_staff_optional_login_manager.sql.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.staff_roles') IS NULL THEN
    RAISE EXCEPTION 'Apply the staff roles base migration before 989_staff_roles_unique_key.sql';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'staff_roles' AND column_name = 'staff_id'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'staff_roles' AND column_name = 'role_id'
  ) THEN
    RAISE EXCEPTION 'staff_roles must have staff_id and role_id columns before applying this migration';
  END IF;
END;
$$;

-- Keep one copy of each assignment if earlier schema drift allowed duplicates.
DELETE FROM public.staff_roles older
 USING public.staff_roles newer
 WHERE older.staff_id = newer.staff_id
   AND older.role_id = newer.role_id
   AND older.ctid > newer.ctid;

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_roles_staff_role
  ON public.staff_roles (staff_id, role_id);

COMMIT;