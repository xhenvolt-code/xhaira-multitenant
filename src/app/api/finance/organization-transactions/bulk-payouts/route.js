import { NextResponse } from 'next/server';
import { getPool, query } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';
import { getMarzpaySettlementAccount } from '@/lib/payments/settlement-account.js';
import { isMarzpayConfigured } from '@/lib/payments/marzpay.js';
import { loadMarzpayPayoutFeeRule } from '@/lib/payments/marzpay-payout-fee.js';
import { prepareBulkPayout } from '@/lib/payments/bulk-payouts.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BATCH_ID = /^[A-Za-z0-9-]{8,64}$/;
const OPEN_STATUSES = ['created', 'processing', 'review'];

const PEOPLE_SQL = {
  members: `SELECT id::text AS id, COALESCE(NULLIF(btrim(full_name), ''), btrim(concat_ws(' ', first_name, other_name, last_name))) AS name,
                   phone, status
              FROM public.members
             WHERE organization_id = $1 AND COALESCE(status, 'active') NOT IN ('deleted', 'archived', 'exited')
               AND ($2 = '' OR full_name ILIKE '%' || $2 || '%' OR phone ILIKE '%' || $2 || '%')
             ORDER BY name LIMIT 1000`,
  staff: `SELECT id::text AS id, COALESCE(NULLIF(btrim(name), ''), full_name) AS name, phone, status
            FROM public.staff
           WHERE organization_id = $1 AND COALESCE(is_active, true) AND COALESCE(status, 'active') NOT IN ('deleted', 'archived', 'terminated')
             AND ($2 = '' OR name ILIKE '%' || $2 || '%' OR phone ILIKE '%' || $2 || '%')
           ORDER BY name LIMIT 1000`,
  beneficiaries: `SELECT id::text AS id,
                         btrim(concat_ws(' ', first_name, middle_name, last_name)) AS name,
                         COALESCE(NULLIF(btrim(phone), ''), NULLIF(btrim(guardian_phone), '')) AS phone,
                         CASE WHEN NULLIF(btrim(phone), '') IS NULL AND NULLIF(btrim(guardian_phone), '') IS NOT NULL
                              THEN guardian_name END AS paid_through,
                         status
                    FROM public.community_beneficiaries
                   WHERE organization_id = $1 AND COALESCE(status, 'active') NOT IN ('deleted', 'archived')
                     AND ($2 = '' OR concat_ws(' ', first_name, middle_name, last_name, preferred_name) ILIKE '%' || $2 || '%'
                          OR phone ILIKE '%' || $2 || '%')
                   ORDER BY name LIMIT 1000`,
};

/** GET ?source=members|staff|beneficiaries&q=  → people with phone numbers
 *  GET ?batch_id=…                            → progress of a bulk payout */
export async function GET(request) {
  const permission = await requirePermission(request, 'finance.manage');
  if (permission instanceof NextResponse) return permission;
  const organizationId = permission.auth.organizationId;
  if (!organizationId) return NextResponse.json({ success: false, error: 'Organization context required' }, { status: 400 });
  const { searchParams } = new URL(request.url);

  try {
    return await runWithOrganizationContext(organizationId, async () => {
      const batchId = searchParams.get('batch_id');
      if (batchId) {
        if (!BATCH_ID.test(batchId)) return NextResponse.json({ success: false, error: 'Invalid batch' }, { status: 400 });
        const result = await query(
          `SELECT id, (metadata->>'bulk_index')::int AS bulk_index, status, provider_status, failure_reason,
                  amount_minor, COALESCE((fee_calculation->>'marzpay_payout_fee_minor')::bigint, 0) AS charge_minor,
                  transaction_id, phone_masked, metadata->>'receiver_name' AS receiver_name, created_at, settled_at
             FROM public.payment_intents
            WHERE organization_id = $1 AND direction = 'disbursement'
              AND metadata->>'bulk_batch_id' = $2
            ORDER BY (metadata->>'bulk_index')::int`,
          [organizationId, batchId]
        );
        return NextResponse.json({ success: true, data: result.rows });
      }

      const source = searchParams.get('source');
      if (!PEOPLE_SQL[source]) return NextResponse.json({ success: false, error: 'source must be members, staff or beneficiaries' }, { status: 400 });
      const q = String(searchParams.get('q') || '').trim().slice(0, 100);
      const result = await query(PEOPLE_SQL[source], [organizationId, q]);
      return NextResponse.json({ success: true, data: result.rows });
    });
  } catch (error) {
    console.error('[Bulk payouts] Load failed:', error);
    return NextResponse.json({ success: false, error: 'Failed to load bulk payout data' }, { status: 500 });
  }
}

/** POST { recipients: [{name, phone, amount}], default_amount } → checked batch with charges and the balance it needs. */
export async function POST(request) {
  const permission = await requirePermission(request, 'finance.manage');
  if (permission instanceof NextResponse) return permission;
  const organizationId = permission.auth.organizationId;
  if (!organizationId) return NextResponse.json({ success: false, error: 'Organization context required' }, { status: 400 });
  const body = await request.json().catch(() => null);
  if (!body || !Array.isArray(body.recipients) || !body.recipients.length) {
    return NextResponse.json({ success: false, error: 'Add at least one person to pay' }, { status: 400 });
  }

  try {
    return await runWithOrganizationContext(organizationId, async () => {
      if (!isMarzpayConfigured()) return NextResponse.json({ success: false, error: 'MarzPay is not configured' }, { status: 503 });
      const account = await getMarzpaySettlementAccount(organizationId);
      if (!account) {
        return NextResponse.json({ success: false, error: 'Configure an active UGX MarzPay settlement account in Settings first' }, { status: 409 });
      }
      const client = await getPool().connect();
      let feeRule; let balance; let reserved;
      try {
        await client.query('BEGIN');
        feeRule = await loadMarzpayPayoutFeeRule(client);
        balance = await client.query(
          `SELECT COALESCE(SUM(amount), 0)::numeric AS amount FROM ledger
            WHERE organization_id = public.current_organization_id() AND account_id = $1`, [account.id]);
        reserved = await client.query(
          `SELECT COALESCE(SUM(amount_minor + COALESCE((fee_calculation->>'marzpay_payout_fee_minor')::numeric, 0)), 0)::numeric AS amount
             FROM payment_intents
            WHERE organization_id = public.current_organization_id()
              AND organization_account_id = $1 AND direction = 'disbursement'
              AND status = ANY($2::text[])`, [account.id, OPEN_STATUSES]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
      const prepared = prepareBulkPayout(body.recipients, { defaultAmount: body.default_amount, feeRule });
      const available = Number(balance.rows[0]?.amount || 0) - Number(reserved.rows[0]?.amount || 0);
      return NextResponse.json({
        success: true,
        account: { id: account.id, name: account.name },
        available,
        enough: prepared.validCount > 0 && prepared.grandTotal <= available,
        ...prepared,
      });
    });
  } catch (error) {
    console.error('[Bulk payouts] Preview failed:', error);
    return NextResponse.json({ success: false, error: 'Failed to check the bulk payout' }, { status: 500 });
  }
}
