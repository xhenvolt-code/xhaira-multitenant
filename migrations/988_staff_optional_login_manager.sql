-- Support staff records without login accounts and enforce manager references.
-- Apply after 987_staff_schema_recovery.sql.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.staff') IS NULL OR to_regclass('public.users') IS NULL THEN
    RAISE EXCEPTION 'Apply staff and users base migrations before 988_staff_optional_login_manager.sql';
  END IF;
  IF to_regprocedure('public.enforce_same_organization_reference()') IS NULL THEN
    RAISE EXCEPTION 'Apply organization multitenancy migration 956 before 988_staff_optional_login_manager.sql';
  END IF;
END;
$$;

ALTER TABLE public.staff
  ALTER COLUMN email DROP NOT NULL,
  ALTER COLUMN user_id DROP NOT NULL,
  ALTER COLUMN linked_user_id DROP NOT NULL;

UPDATE public.staff s
   SET manager_id = NULL
 WHERE s.manager_id IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.staff manager
      WHERE manager.id = s.manager_id
        AND manager.organization_id = s.organization_id
   );

DO $$
DECLARE manager_attnum SMALLINT;
BEGIN
  SELECT attnum INTO manager_attnum
    FROM pg_attribute
   WHERE attrelid = 'public.staff'::regclass AND attname = 'manager_id' AND NOT attisdropped;

  IF manager_attnum IS NULL THEN
    RAISE EXCEPTION 'staff.manager_id is missing; apply 987_staff_schema_recovery.sql first';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint c
     WHERE c.conrelid = 'public.staff'::regclass
       AND c.contype = 'f'
       AND manager_attnum = ANY(c.conkey)
  ) THEN
    ALTER TABLE public.staff
      ADD CONSTRAINT staff_manager_id_fkey
      FOREIGN KEY (manager_id) REFERENCES public.staff(id) ON DELETE SET NULL;
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_staff_manager_id
  ON public.staff (manager_id) WHERE manager_id IS NOT NULL;

DROP TRIGGER IF EXISTS org_ref_staff_manager_id ON public.staff;
CREATE TRIGGER org_ref_staff_manager_id
  BEFORE INSERT OR UPDATE OF manager_id, organization_id ON public.staff
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_same_organization_reference(
    'manager_id', 'public', 'staff', 'id'
  );

COMMIT;
