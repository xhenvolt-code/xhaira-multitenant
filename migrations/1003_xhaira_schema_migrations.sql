-- 1003: Track which Xhaira migration files have been applied to this database.
--
-- Why: production broke on 2026-12-19 because code that reads
-- members.photo_public_id was deployed before 1001 was applied. Nothing
-- recorded which files had run. `npm run xhaira:migrations:check` reads this
-- table (read-only) and lists files in migrations/ that are not recorded.
--
-- Baseline: after this file, run `node scripts/xhaira-migrate.mjs --baseline 1001`
-- to record every file numbered up to and including 1001 as 'baseline'
-- (assumed applied, because production runs on that schema). 1002 and later
-- are recorded by scripts/xhaira-migrate.mjs when you apply them.
--
-- Not tenant data: no organization_id, no RLS, and no grant to xhaira_runtime.
-- Safe to re-run.

BEGIN;

CREATE TABLE IF NOT EXISTS public.xhaira_schema_migrations (
  filename   TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_by TEXT NOT NULL DEFAULT current_user,
  source     TEXT NOT NULL DEFAULT 'script' CHECK (source IN ('baseline', 'script'))
);

REVOKE ALL ON public.xhaira_schema_migrations FROM PUBLIC;

COMMIT;
