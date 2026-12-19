-- 1005: staff.full_name, first_name, last_name follow staff.name.
--
-- Production's staff table has only `name`, but several queries read
-- s.full_name, s.first_name or s.last_name (role details, user permissions,
-- advances, banking accounts, loans, messaging) and fail with
-- "column s.full_name does not exist". These are generated columns: they
-- are always derived from `name`, so they cannot drift and nothing writes
-- them. Idempotent: columns that already exist are left as they are.

BEGIN;

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS full_name TEXT
    GENERATED ALWAYS AS (NULLIF(btrim(name), '')) STORED;

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS first_name TEXT
    GENERATED ALWAYS AS (NULLIF(split_part(btrim(name), ' ', 1), '')) STORED;

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS last_name TEXT
    GENERATED ALWAYS AS (NULLIF(btrim(regexp_replace(btrim(name), '^\S+\s*', '')), '')) STORED;

COMMIT;
