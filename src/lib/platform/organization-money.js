import { getPool, query } from '@/lib/db.js';
import { createMobileMoneyCollection, syncMobileMoneyIntent } from '@/lib/payment-collection-service.js';
import { createOrganizationMobileMoneyDisbursement } from '@/lib/payment-disbursement-service.js';

/**
 * Deposits and withdrawals a platform administrator makes on an organization's
 * account. Every function runs inside runWithOrganizationContext, uses the same
 * services as the organization itself, and posts to the organization's own
 * books, where the entry is labelled as recorded by the platform.
 */
function callbackUrl() {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_APP_URL || process.env.API_URL);
    return url.protocol === 'https:' ? `${url.origin}/api/webhooks/marzpay` : null;
  } catch { return null; }
}

const RESERVED_SQL = `
  SELECT COALESCE(SUM(amount_minor + COALESCE((fee_calculation->>'marzpay_payout_fee_minor')::numeric, 0)), 0)
    FROM public.payment_intents
   WHERE organization_id = $1 AND settlement_account_id = $2 AND direction = 'disbursement'
     AND status IN ('created', 'processing', 'review')`;

async function moveByMarzpay(req, admin) {
  const ready = await query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'payment_intents' AND column_name = 'platform_admin_id'`
  );
  if (!ready.rows[0]) {
    return { status: 503, body: { success: false, error: 'MarzPay from the platform is not ready: apply migration 1008_platform_admin_payments.sql. Nothing was sent.' } };
  }
  const recordedBy = platformLabel(admin);
  const common = {
    amountUgx: Number(req.amount), phone: req.phone, organizationAccountId: req.accountId,
    idempotencyKey: req.idempotencyKey, userId: null, platformAdminId: admin.id,
    callbackUrl: callbackUrl(), reason: req.reason,
  };
  const started = req.action === 'deposit'
    ? await createMobileMoneyCollection({ ...common, depositorName: req.person, receiverName: null, platformRecordedBy: recordedBy })
    : await createOrganizationMobileMoneyDisbursement({
      ...common, receiverName: req.person,
      organizationTransaction: {
        transaction_scope: 'organization', account_id: req.accountId, classification: 'platform_withdrawal',
        transaction_date: new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10),
        external_reference: req.reference, withdrawn_to: req.person, request_fingerprint: req.fingerprint,
        platform_admin_id: admin.id, platform_recorded_by: recordedBy,
      },
    });
  if (!started.ok) {
    return { status: started.status, body: { success: false, id: started.id, status: started.state, error: started.error } };
  }
  return {
    status: started.duplicate ? 200 : 202,
    body: { success: true, duplicate: Boolean(started.duplicate), data: { id: started.id, status: started.status, failure_reason: started.failureReason || null } },
  };
}

async function moveOnBooks(req, admin) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    // The account row lock serializes this with the organization's own payouts and withdrawals.
    const account = (await client.query(
      `SELECT id, name, currency, is_active, status FROM public.accounts
        WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
      [req.accountId, req.organizationId]
    )).rows[0];
    if (!account || account.is_active !== true || account.status !== 'active') {
      await client.query('ROLLBACK');
      return { status: 400, body: { success: false, error: 'Choose an active account of this organization' } };
    }
    const previous = (await client.query(
      `SELECT id, receipt_number, metadata->>'request_fingerprint' AS fingerprint FROM public.transactions
        WHERE organization_id = $1 AND metadata ? 'idempotency_key' AND metadata->>'idempotency_key' = $2`,
      [req.organizationId, req.idempotencyKey]
    )).rows[0];
    if (previous) {
      await client.query('ROLLBACK');
      return previous.fingerprint === req.fingerprint
        ? { status: 200, body: { success: true, duplicate: true, data: { transaction_id: previous.id, receipt_number: previous.receipt_number, status: 'recorded' } } }
        : { status: 409, body: { success: false, error: 'Idempotency-Key was already used for a different transaction' } };
    }
    if (req.action === 'withdrawal') {
      const check = (await client.query(
        `SELECT b.available, b.available >= $3::numeric AS enough
           FROM (SELECT (SELECT COALESCE(SUM(amount), 0) FROM public.ledger WHERE organization_id = $1 AND account_id = $2)
                        - (${RESERVED_SQL}) AS available) b`,
        [req.organizationId, req.accountId, req.amount]
      )).rows[0];
      if (!check.enough) {
        await client.query('ROLLBACK');
        return { status: 400, body: { success: false, error: `Not enough money: ${account.currency} ${Number(check.available).toLocaleString('en-US')} is available on ${account.name}` } };
      }
    }
    const recordedBy = platformLabel(admin);
    const metadata = JSON.stringify({
      transaction_scope: 'organization', transaction_type: req.action, account_id: req.accountId, reason: req.reason,
      ...(req.action === 'deposit' ? { paid_by: req.person } : { withdrawn_to: req.person }),
      classification: `platform_${req.action}`, payment_method: req.method, external_reference: req.reference,
      transaction_date: new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10),
      idempotency_key: req.idempotencyKey, request_fingerprint: req.fingerprint,
      platform_admin_id: admin.id, platform_recorded_by: recordedBy,
    });
    const transaction = (await client.query(
      `INSERT INTO public.transactions (organization_id, transaction_type, description, reference, metadata, created_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, NULL) RETURNING id, receipt_number`,
      [req.organizationId, req.action, req.reason, req.reference, metadata]
    )).rows[0];
    await client.query(
      `INSERT INTO public.ledger
         (organization_id, account_id, amount, currency, source_type, source_id, description, category, entry_date, metadata, created_by)
       VALUES ($1, $2, $3::numeric, $4, $5, $6, $7, $8, (NOW() AT TIME ZONE 'Africa/Kampala')::date, $9::jsonb, NULL)`,
      [req.organizationId, req.accountId, req.action === 'deposit' ? req.amount : `-${req.amount}`, account.currency,
        req.action, transaction.id, req.reason, `platform_${req.action}`, metadata]
    );
    await client.query(
      `INSERT INTO public.audit_logs (organization_id, user_id, action, entity_type, entity_id, details)
       VALUES ($1, NULL, $2, 'organization_transaction', $3, $4::jsonb)`,
      [req.organizationId, req.action.toUpperCase(), transaction.id, JSON.stringify({
        account_id: req.accountId, amount: req.amount, currency: account.currency, reason: req.reason,
        payment_method: req.method, platform_admin_id: admin.id, platform_recorded_by: recordedBy,
      })]
    );
    await client.query('COMMIT');
    return { status: 201, body: { success: true, data: { transaction_id: transaction.id, receipt_number: transaction.receipt_number, status: 'recorded' } } };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.release();
  }
}

function platformLabel(admin) {
  return `Xhaira platform (${String(admin.name || 'administrator').slice(0, 120)})`;
}

export function movePlatformMoney(req, admin) {
  return req.method === 'marzpay' ? moveByMarzpay(req, admin) : moveOnBooks(req, admin);
}

/** Current state of a MarzPay payment a platform administrator started. */
export async function platformPaymentStatus(intentId) {
  const own = await query('SELECT id FROM public.payment_intents WHERE id = $1 AND platform_admin_id IS NOT NULL', [intentId]);
  if (!own.rows[0]) return null;
  await syncMobileMoneyIntent(intentId);
  return (await query(
    `SELECT id, direction, status, failure_reason, ledger_status, transaction_id
       FROM public.payment_intents WHERE id = $1`, [intentId]
  )).rows[0];
}
