import { NextResponse } from 'next/server';
import { canUser } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import {
  MARZPAY_COLLECTION_FEE_KEY,
  MARZPAY_RECONCILIATION_ACCOUNT_KEY,
  MARZPAY_SETTLEMENT_ACCOUNT_KEY,
} from '@/lib/payments/settlement-account.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';
import { normalizeFeeRule, ORGANIZATION_FEE_KEYS } from '@/lib/fees/organization-fees.js';
import { MARZPAY_PAYOUT_FEE_KEY } from '@/lib/payments/marzpay-payout-fee.js';

const ORGANIZATION_FEE_RULE_KEYS = [ORGANIZATION_FEE_KEYS.deposit, ORGANIZATION_FEE_KEYS.withdrawal];

// GET /api/sacco-configurations — List all SACCO configuration toggles
export async function GET(request) {
  try {
    const perm = await requirePermission(request, 'finance.view');
    if (perm instanceof NextResponse) return perm;

    const { searchParams } = new URL(request.url);
    const category = searchParams.get('category');

    let sql = `SELECT * FROM sacco_configurations ORDER BY category, config_key`;
    const params = [];
    if (category) {
      sql = `SELECT * FROM sacco_configurations WHERE category = $1 ORDER BY config_key`;
      params.push(category);
    }

    const result = await runWithOrganizationContext(perm.auth.organizationId, async () => {
      const [configurations, settlementAccounts, reconciliationAccounts, feeIncomeAccounts] = await Promise.all([
        query(sql, params),
        query(
          `SELECT id, name, type, currency
             FROM accounts
            WHERE organization_id = $1 AND type = 'mobile_money'
              AND currency = 'UGX' AND is_active = true
              AND status = 'active'
            ORDER BY name`,
          [perm.auth.organizationId]
        ),
        query(
          `SELECT id, name, type, currency
             FROM accounts
            WHERE organization_id = $1 AND type = 'system'
              AND currency = 'UGX' AND is_active = true
              AND status = 'active'
            ORDER BY name`,
          [perm.auth.organizationId]
        ),
        query(
          `SELECT id, name, type, currency
             FROM accounts
            WHERE organization_id = $1 AND type IN ('system', 'internal')
              AND currency = 'UGX' AND is_active = true
              AND status = 'active'
            ORDER BY name`,
          [perm.auth.organizationId]
        ),
      ]);
      return { configurations, settlementAccounts, reconciliationAccounts, feeIncomeAccounts };
    });
    return NextResponse.json({
      success: true,
      data: result.configurations.rows,
      settlementAccounts: result.settlementAccounts.rows,
      reconciliationAccounts: result.reconciliationAccounts.rows,
      feeIncomeAccounts: result.feeIncomeAccounts.rows,
      canManage: await canUser(perm.auth, 'org.settings.sacco.manage'),
    });
  } catch (error) {
    console.error('[Config] GET error:', error.message);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// POST /api/sacco-configurations — Upsert a configuration value
export async function POST(request) {
  try {
    const perm = await requirePermission(request, 'finance.manage');
    if (perm instanceof NextResponse) return perm;
    if (!(await canUser(perm.auth, 'org.settings.sacco.manage'))) {
      return NextResponse.json({ success: false, error: 'Only the organization administrator can change SACCO settings' }, { status: 403 });
    }
    const { auth } = perm;

    const body = await request.json();
    const { config_key, config_value, label, description, config_type, category } = body;

    if (!config_key) {
      return NextResponse.json({ success: false, error: 'config_key is required' }, { status: 400 });
    }
    let normalizedConfigValue = config_value;
    if (config_key === MARZPAY_SETTLEMENT_ACCOUNT_KEY) {
      if (typeof config_value !== 'string' || (config_value !== '' &&
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(config_value))) {
        return NextResponse.json({ success: false, error: 'Select a valid organization settlement account' }, { status: 400 });
      }
      normalizedConfigValue = config_value;
    }
    if (config_key === MARZPAY_RECONCILIATION_ACCOUNT_KEY) {
      if (typeof config_value !== 'string' || (config_value !== '' &&
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(config_value))) {
        return NextResponse.json({ success: false, error: 'Select a valid organization reconciliation account' }, { status: 400 });
      }
      normalizedConfigValue = config_value;
    }
    if (config_key === MARZPAY_PAYOUT_FEE_KEY) {
      try {
        // MarzPay always charges for payouts, so this price list cannot be switched off.
        normalizedConfigValue = { ...normalizeFeeRule(config_value), enabled: true };
      } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 400 });
      }
    }
    if (ORGANIZATION_FEE_RULE_KEYS.includes(config_key)) {
      try {
        normalizedConfigValue = normalizeFeeRule(config_value);
      } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 400 });
      }
    }
    if (config_key === ORGANIZATION_FEE_KEYS.incomeAccount) {
      if (typeof config_value !== 'string' || (config_value !== '' &&
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(config_value))) {
        return NextResponse.json({ success: false, error: 'Fee income account must be an account id' }, { status: 400 });
      }
      normalizedConfigValue = config_value;
    }
    if (config_key === MARZPAY_COLLECTION_FEE_KEY) {
      const basisPoints = config_value?.basis_points;
      if (config_value?.version !== 1 || config_value?.fee_bearer !== 'payer' ||
          !Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > 10000) {
        return NextResponse.json({ success: false, error: 'Collection fee must be a version 1 payer-borne percentage from 0% to 100%' }, { status: 400 });
      }
      normalizedConfigValue = { version: 1, basis_points: basisPoints, fee_bearer: 'payer' };
    }
    if (config_key === 'transfers.approval_threshold') {
      const amount = typeof config_value === 'object' && config_value !== null
        ? Number(config_value.amount)
        : Number(config_value);
      if (!Number.isFinite(amount) || amount < 0) {
        return NextResponse.json({ success: false, error: 'Approval threshold must be a non-negative amount' }, { status: 400 });
      }
      normalizedConfigValue = { amount };
    }

    const policyValues = {
      'groups.requirement': ['required', 'optional', 'disabled'],
      'groups.nature': ['member_type', 'sub_organization', 'both'],
      'groups.cardinality': ['one', 'many'],
    };
    if (policyValues[config_key] && !policyValues[config_key].includes(config_value)) {
      return NextResponse.json({ success: false, error: `Invalid value for ${config_key}` }, { status: 400 });
    }
    if (config_key.startsWith('groups.') && !policyValues[config_key]) {
      return NextResponse.json({ success: false, error: 'Unknown group policy setting' }, { status: 400 });
    }
    const policyError = await runWithOrganizationContext(auth.organizationId, async () => {
      if (config_key === 'groups.cardinality' && config_value === 'one') {
        const conflicts = await query(`SELECT member_id FROM member_group_links GROUP BY member_id HAVING COUNT(*) > 1 LIMIT 1`);
        if (conflicts.rows[0]) return NextResponse.json({ success: false, error: 'Move members to one group each before changing this policy' }, { status: 409 });
      }
      if (config_key === 'groups.requirement' && config_value === 'required') {
        const nature = await query(`SELECT config_value FROM sacco_configurations WHERE config_key = 'groups.nature'`);
        if (!['sub_organization', 'both'].includes(nature.rows[0]?.config_value ?? 'member_type')) {
          return NextResponse.json({ success: false, error: 'Required group membership needs a group model that contains individual members' }, { status: 400 });
        }
      }
      if (config_key === 'groups.nature' && config_value === 'member_type') {
        const requirement = await query(`SELECT config_value FROM sacco_configurations WHERE config_key = 'groups.requirement'`);
        if ((requirement.rows[0]?.config_value ?? 'optional') === 'required') {
          return NextResponse.json({ success: false, error: 'Change the group requirement before switching to member-type groups' }, { status: 400 });
        }
      }
      if ((config_key === 'groups.requirement' && config_value === 'disabled') ||
          (config_key === 'groups.nature' && config_value === 'sub_organization')) {
        const financialGroups = await query(`SELECT 1 FROM member_groups g
          WHERE g.group_member_id IS NOT NULL AND (
            EXISTS (SELECT 1 FROM member_accounts ma WHERE ma.member_id = g.group_member_id)
            OR EXISTS (SELECT 1 FROM loans l WHERE l.member_id = g.group_member_id)
          ) LIMIT 1`);
        if (financialGroups.rows[0]) {
          return NextResponse.json({ success: false, error: 'Close or migrate group financial accounts and loans before changing this policy' }, { status: 409 });
        }
      }
      return null;
    });
    if (policyError) return policyError;

    const client = await getPool().connect();
    let saved;
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.organization_id', $1, true)", [auth.organizationId]);
      const context = await client.query('SELECT public.current_organization_id() AS organization_id');
      if (context.rows[0]?.organization_id !== auth.organizationId) {
        throw Object.assign(new Error('Authenticated organization context is missing or inconsistent. Please sign in again.'), { status: 403 });
      }
      if (config_key === MARZPAY_SETTLEMENT_ACCOUNT_KEY && normalizedConfigValue) {
        const account = await client.query(
          `SELECT id FROM accounts
            WHERE id = $1 AND organization_id = $2
              AND type = 'mobile_money' AND currency = 'UGX'
              AND is_active = true AND status = 'active'`,
          [normalizedConfigValue, auth.organizationId]
        );
        if (!account.rows[0]) {
          throw Object.assign(new Error('Settlement account must be an active UGX mobile-money account belonging to your organization'), { status: 400 });
        }
      }
      if (config_key === MARZPAY_RECONCILIATION_ACCOUNT_KEY && normalizedConfigValue) {
        const account = await client.query(
          `SELECT id FROM accounts
            WHERE id = $1 AND organization_id = $2
              AND type = 'system' AND currency = 'UGX'
              AND is_active = true AND status = 'active'`,
          [normalizedConfigValue, auth.organizationId]
        );
        if (!account.rows[0]) {
          throw Object.assign(new Error('Reconciliation account must be an active UGX system account belonging to your organization'), { status: 400 });
        }
      }
      if (config_key === ORGANIZATION_FEE_KEYS.incomeAccount) {
        if (normalizedConfigValue) {
          const account = await client.query(
            `SELECT id FROM accounts
              WHERE id = $1 AND organization_id = $2
                AND type IN ('system', 'internal') AND currency = 'UGX'
                AND is_active = true AND status = 'active'`,
            [normalizedConfigValue, auth.organizationId]
          );
          if (!account.rows[0]) {
            throw Object.assign(new Error('Fee income account must be an active UGX system or internal account belonging to your organization'), { status: 400 });
          }
        } else {
          const enabled = await client.query(
            `SELECT 1 FROM sacco_configurations
              WHERE organization_id = $1 AND config_key = ANY($2::text[])
                AND (config_value->>'enabled')::boolean IS TRUE`,
            [auth.organizationId, ORGANIZATION_FEE_RULE_KEYS]
          );
          if (enabled.rows[0]) {
            throw Object.assign(new Error('Switch off deposit and withdrawal fees before removing the fee income account'), { status: 400 });
          }
        }
      }
      if (ORGANIZATION_FEE_RULE_KEYS.includes(config_key) && normalizedConfigValue.enabled) {
        const income = await client.query(
          `SELECT a.id FROM sacco_configurations c
             JOIN accounts a ON a.id::text = c.config_value #>> '{}' AND a.organization_id = c.organization_id
            WHERE c.organization_id = $1 AND c.config_key = $2
              AND a.type IN ('system', 'internal') AND a.currency = 'UGX'
              AND a.is_active = true AND a.status = 'active'`,
          [auth.organizationId, ORGANIZATION_FEE_KEYS.incomeAccount]
        );
        if (!income.rows[0]) {
          throw Object.assign(new Error('Choose the account that receives organization fees before switching a fee on'), { status: 400 });
        }
      }
      const actor = await client.query('SELECT organization_id FROM users WHERE id = $1', [auth.userId]);
      if (actor.rows[0]?.organization_id !== auth.organizationId) {
        throw Object.assign(new Error('Your account is not linked to the active organization. Sign out and sign in again.'), { status: 403 });
      }
      const oldResult = await client.query('SELECT * FROM sacco_configurations WHERE organization_id = $1 AND config_key = $2', [auth.organizationId, config_key]);
      const result = await client.query(
        `INSERT INTO sacco_configurations (organization_id, config_key, config_value, label, description, config_type, category, updated_by)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8)
         ON CONFLICT (organization_id, config_key) DO UPDATE SET
           config_value = EXCLUDED.config_value,
           label = COALESCE(EXCLUDED.label, sacco_configurations.label),
           description = COALESCE(EXCLUDED.description, sacco_configurations.description),
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
         RETURNING *`,
        [
          auth.organizationId,
          config_key,
          JSON.stringify(normalizedConfigValue !== undefined ? normalizedConfigValue : true),
          label || (config_key === MARZPAY_SETTLEMENT_ACCOUNT_KEY
            ? 'MarzPay settlement account'
            : config_key === MARZPAY_RECONCILIATION_ACCOUNT_KEY
              ? 'MarzPay reconciliation account'
            : config_key === MARZPAY_COLLECTION_FEE_KEY ? 'MarzPay collection fee' : null),
          description || (config_key === MARZPAY_SETTLEMENT_ACCOUNT_KEY
            ? 'Organization account used for MarzPay collections and disbursements'
            : config_key === MARZPAY_RECONCILIATION_ACCOUNT_KEY
              ? 'UGX organization system account used as the contra for verified MarzPay payout variances.'
            : config_key === MARZPAY_COLLECTION_FEE_KEY
              ? 'Configured provider surcharge paid by the payer; recorded separately from the net amount credited to the organization and member.'
              : null),
          config_type || (config_key === MARZPAY_SETTLEMENT_ACCOUNT_KEY ||
            config_key === MARZPAY_RECONCILIATION_ACCOUNT_KEY || config_key === MARZPAY_COLLECTION_FEE_KEY
            ? 'json'
            : config_key === 'transfers.approval_threshold' ? 'json' : 'boolean'),
          category || (config_key === MARZPAY_SETTLEMENT_ACCOUNT_KEY ||
            config_key === MARZPAY_RECONCILIATION_ACCOUNT_KEY || config_key === MARZPAY_COLLECTION_FEE_KEY ? 'accounts' : 'general'),
          auth.userId,
        ]
      );

      const oldValue = oldResult.rows[0];
      if (JSON.stringify(oldValue?.config_value ?? null) !== JSON.stringify(result.rows[0]?.config_value ?? null)) {
        await client.query(
          `INSERT INTO member_configuration_audit (setting_type, setting_key, old_value, new_value, changed_by)
           VALUES ('sacco_config', $1, $2::jsonb, $3::jsonb, $4)`,
          [config_key, JSON.stringify(oldValue ?? null), JSON.stringify(result.rows[0]), auth.userId]
        );
      }
      saved = result.rows[0];
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      await client.release();
    }

    return NextResponse.json({ success: true, data: saved });
  } catch (error) {
    console.error('[Config] POST error:', error.message);
    return NextResponse.json({ success: false, error: error.message }, { status: error.status || 500 });
  }
}
