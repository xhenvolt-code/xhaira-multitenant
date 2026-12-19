-- 1002: Create the Xhaira report views that /api/reports and /api/dashboard
-- read but which do not exist in production:
--   ERROR 42P01 relation "v_monthly_financials" does not exist
--   ERROR 42P01 relation "v_prospect_pipeline" does not exist
-- /api/reports (type=overview) loads six views in one Promise.all, so the
-- other missing ones (v_client_summary, v_budget_utilization) would fail it
-- next; v_deal_payment_status serves type=deals. All five are created here.
--
-- They were last defined in 200_new_architecture.sql, before multitenancy
-- (956). That file must not be re-run. These follow 974_finance_schema_recovery:
-- security_invoker (the caller's RLS applies), an explicit organization filter,
-- and SELECT granted to xhaira_runtime only.
--
-- Production schema checked read-only on 2026-12-19:
--   ledger, budgets, expenses, clients, deals exist with the needed columns;
--   prospects and payments DO NOT exist.
-- So each view is built from what exists: without prospects the pipeline view
-- returns no rows; without payments, paid amounts are 0. Re-running this file
-- after those tables are created upgrades the views to the full definitions.
--
-- Safe to re-run. One transaction: all views are created or none.

BEGIN;

DO $migration$
DECLARE
  has_payments  BOOLEAN := to_regclass('public.payments')  IS NOT NULL;
  has_prospects BOOLEAN := to_regclass('public.prospects') IS NOT NULL;
BEGIN
  -- Monthly income/expense trend from the ledger.
  DROP VIEW IF EXISTS public.v_monthly_financials;
  CREATE VIEW public.v_monthly_financials WITH (security_invoker = true) AS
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

  -- Budget utilization from expenses.
  DROP VIEW IF EXISTS public.v_budget_utilization;
  CREATE VIEW public.v_budget_utilization WITH (security_invoker = true) AS
  SELECT
    b.id AS budget_id, b.name, b.category, b.amount AS budgeted, b.currency, b.period,
    b.start_date, b.end_date,
    COALESCE(SUM(e.amount) FILTER (WHERE e.status NOT IN ('void', 'rejected')), 0) AS spent,
    b.amount - COALESCE(SUM(e.amount) FILTER (WHERE e.status NOT IN ('void', 'rejected')), 0) AS remaining,
    CASE WHEN b.amount > 0
      THEN ROUND((COALESCE(SUM(e.amount) FILTER (WHERE e.status NOT IN ('void', 'rejected')), 0) / b.amount) * 100, 2)
      ELSE 0 END AS utilization_pct,
    b.alert_threshold, b.is_active
  FROM public.budgets b
  LEFT JOIN public.expenses e
    ON e.budget_id = b.id
   AND e.organization_id = b.organization_id
   AND e.expense_date BETWEEN b.start_date AND b.end_date
  WHERE b.organization_id = public.current_organization_id()
  GROUP BY b.id, b.name, b.category, b.amount, b.currency, b.period, b.start_date, b.end_date,
           b.alert_threshold, b.is_active;

  -- Prospect pipeline.
  DROP VIEW IF EXISTS public.v_prospect_pipeline;
  IF has_prospects THEN
    EXECUTE $v$
      CREATE VIEW public.v_prospect_pipeline WITH (security_invoker = true) AS
      SELECT p.stage::VARCHAR AS stage,
             COUNT(*) AS count,
             COALESCE(SUM(p.estimated_value), 0)::NUMERIC AS total_value,
             COALESCE(AVG(p.estimated_value), 0)::NUMERIC AS avg_value
      FROM public.prospects p
      WHERE p.organization_id = public.current_organization_id()
        AND COALESCE(p.stage, 'new') NOT IN ('won', 'lost')
      GROUP BY p.stage
      ORDER BY CASE p.stage WHEN 'new' THEN 1 WHEN 'contacted' THEN 2 WHEN 'qualified' THEN 3
                            WHEN 'proposal' THEN 4 WHEN 'negotiation' THEN 5 ELSE 6 END
    $v$;
  ELSE
    -- No prospects table yet: same columns, no rows.
    CREATE VIEW public.v_prospect_pipeline WITH (security_invoker = true) AS
    SELECT NULL::VARCHAR AS stage, 0::BIGINT AS count, 0::NUMERIC AS total_value, 0::NUMERIC AS avg_value
    WHERE false;
  END IF;

  -- Client summary and deal payment status (paid amounts need payments).
  DROP VIEW IF EXISTS public.v_client_summary;
  DROP VIEW IF EXISTS public.v_deal_payment_status;
  IF has_payments THEN
    EXECUTE $v$
      CREATE VIEW public.v_deal_payment_status WITH (security_invoker = true) AS
      SELECT d.id AS deal_id, d.title, d.client_id, d.total_amount, d.currency, d.status,
             COALESCE(pd.paid, 0) AS paid_amount,
             d.total_amount - COALESCE(pd.paid, 0) AS remaining_amount,
             COALESCE(pd.payment_count, 0) AS payment_count,
             CASE WHEN COALESCE(pd.paid, 0) >= d.total_amount THEN 'fully_paid'
                  WHEN COALESCE(pd.paid, 0) > 0 THEN 'partially_paid'
                  ELSE 'unpaid' END AS payment_status
      FROM public.deals d
      LEFT JOIN (
        SELECT p.deal_id, SUM(p.amount) AS paid, COUNT(*) AS payment_count
        FROM public.payments p
        WHERE p.status = 'completed' AND p.organization_id = public.current_organization_id()
        GROUP BY p.deal_id
      ) pd ON pd.deal_id = d.id
      WHERE d.organization_id = public.current_organization_id()
    $v$;
    EXECUTE $v$
      CREATE VIEW public.v_client_summary WITH (security_invoker = true) AS
      SELECT c.id AS client_id, c.company_name, c.status,
             COUNT(DISTINCT d.id) AS deal_count,
             COALESCE(SUM(d.total_amount), 0) AS total_deal_value,
             COALESCE(SUM(pd.paid), 0) AS total_paid,
             MAX(pd.last_payment_date) AS last_payment_date,
             MIN(d.created_at) AS first_deal_date
      FROM public.clients c
      LEFT JOIN public.deals d ON d.client_id = c.id AND d.organization_id = c.organization_id
      LEFT JOIN (
        SELECT p.deal_id, SUM(p.amount) AS paid, MAX(p.payment_date) AS last_payment_date
        FROM public.payments p
        WHERE p.status = 'completed' AND p.organization_id = public.current_organization_id()
        GROUP BY p.deal_id
      ) pd ON pd.deal_id = d.id
      WHERE c.organization_id = public.current_organization_id()
      GROUP BY c.id, c.company_name, c.status
    $v$;
  ELSE
    -- No payments table yet: every deal is unpaid.
    CREATE VIEW public.v_deal_payment_status WITH (security_invoker = true) AS
    SELECT d.id AS deal_id, d.title, d.client_id, d.total_amount, d.currency, d.status,
           0::NUMERIC AS paid_amount,
           d.total_amount AS remaining_amount,
           0::BIGINT AS payment_count,
           'unpaid'::TEXT AS payment_status
    FROM public.deals d
    WHERE d.organization_id = public.current_organization_id();

    CREATE VIEW public.v_client_summary WITH (security_invoker = true) AS
    SELECT c.id AS client_id, c.company_name, c.status,
           COUNT(DISTINCT d.id) AS deal_count,
           COALESCE(SUM(d.total_amount), 0) AS total_deal_value,
           0::NUMERIC AS total_paid,
           NULL::DATE AS last_payment_date,
           MIN(d.created_at) AS first_deal_date
    FROM public.clients c
    LEFT JOIN public.deals d ON d.client_id = c.id AND d.organization_id = c.organization_id
    WHERE c.organization_id = public.current_organization_id()
    GROUP BY c.id, c.company_name, c.status;
  END IF;

  REVOKE ALL ON public.v_monthly_financials, public.v_budget_utilization, public.v_prospect_pipeline,
                public.v_client_summary, public.v_deal_payment_status FROM PUBLIC;
  GRANT SELECT ON public.v_monthly_financials, public.v_budget_utilization, public.v_prospect_pipeline,
                  public.v_client_summary, public.v_deal_payment_status TO xhaira_runtime;
END
$migration$;

COMMIT;
