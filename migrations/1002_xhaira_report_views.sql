-- 1002: Recreate the Xhaira report views that /api/reports and /api/dashboard
-- read but which do not exist in production:
--   ERROR 42P01 relation "v_monthly_financials" does not exist
--   ERROR 42P01 relation "v_prospect_pipeline" does not exist
--
-- They were last defined in 200_new_architecture.sql, before multitenancy
-- (956). That file must not be re-run. These definitions follow the pattern of
-- 974_finance_schema_recovery.sql: security_invoker so RLS of the caller applies,
-- plus an explicit organization filter, and a grant to xhaira_runtime only.
--
-- Columns used are the ones live code already writes/reads:
--   ledger.entry_date, ledger.amount           (src/app/api/expenses/route.js:76)
--   prospects.stage, prospects.estimated_value (src/app/api/prospects/route.js:90)
--
-- Safe to re-run. Runs in one transaction: either both views exist or neither.

BEGIN;

DROP VIEW IF EXISTS public.v_monthly_financials;
CREATE VIEW public.v_monthly_financials
WITH (security_invoker = true)
AS
SELECT
  DATE_TRUNC('month', l.entry_date)::DATE AS month,
  COALESCE(SUM(l.amount) FILTER (WHERE l.amount > 0), 0) AS income,
  COALESCE(SUM(ABS(l.amount)) FILTER (WHERE l.amount < 0), 0) AS expenses,
  COALESCE(SUM(l.amount), 0) AS net,
  COUNT(*) AS transaction_count
FROM public.ledger l
WHERE l.organization_id = public.current_organization_id()
GROUP BY DATE_TRUNC('month', l.entry_date)
ORDER BY month DESC;

DROP VIEW IF EXISTS public.v_prospect_pipeline;
CREATE VIEW public.v_prospect_pipeline
WITH (security_invoker = true)
AS
SELECT
  p.stage,
  COUNT(*) AS count,
  COALESCE(SUM(p.estimated_value), 0) AS total_value,
  COALESCE(AVG(p.estimated_value), 0) AS avg_value
FROM public.prospects p
WHERE p.organization_id = public.current_organization_id()
  AND COALESCE(p.stage, 'new') NOT IN ('won', 'lost')
GROUP BY p.stage
ORDER BY
  CASE p.stage
    WHEN 'new' THEN 1
    WHEN 'contacted' THEN 2
    WHEN 'qualified' THEN 3
    WHEN 'proposal' THEN 4
    WHEN 'negotiation' THEN 5
    ELSE 6
  END;

REVOKE ALL ON public.v_monthly_financials, public.v_prospect_pipeline FROM PUBLIC;
GRANT SELECT ON public.v_monthly_financials, public.v_prospect_pipeline TO xhaira_runtime;

COMMIT;
