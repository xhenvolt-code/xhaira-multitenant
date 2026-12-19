/**
 * Database side of Xhaira organization deposit/withdrawal fees.
 * Every function takes the caller's client so the fee is posted in the same
 * database transaction as the deposit or withdrawal it belongs to: both are
 * saved, or neither is.
 */
import { calculateLayeredFees, ORGANIZATION_FEE_KEYS, readFeeRule } from './organization-fees.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The active fee rule for a direction plus the account that receives fees,
 * or null when no fee applies. Runs inside the organization context.
 */
export async function loadOrganizationFeeSetup(client, direction) {
  const ruleKey = ORGANIZATION_FEE_KEYS[direction];
  if (!ruleKey) throw new TypeError('direction must be deposit or withdrawal');
  const result = await client.query(
    `SELECT config_key, config_value
       FROM sacco_configurations
      WHERE organization_id = public.current_organization_id()
        AND config_key = ANY($1::text[])`,
    [[ruleKey, ORGANIZATION_FEE_KEYS.incomeAccount]]
  );
  const values = Object.fromEntries(result.rows.map((row) => [row.config_key, row.config_value]));
  const rule = readFeeRule(values[ruleKey]);
  if (!rule) return null;
  const incomeAccountId = values[ORGANIZATION_FEE_KEYS.incomeAccount];
  if (typeof incomeAccountId !== 'string' || !UUID.test(incomeAccountId)) {
    // Settings refuse to switch a fee on without an income account; if it was
    // removed later, charge nothing rather than post to nowhere.
    console.error(`[Organization fees] ${direction} fee is on but no fee income account is set; no fee charged`);
    return null;
  }
  const account = await client.query(
    `SELECT id FROM accounts
      WHERE id = $1 AND organization_id = public.current_organization_id()
        AND type IN ('system', 'internal') AND currency = 'UGX'
        AND is_active = true AND status = 'active'`,
    [incomeAccountId]
  );
  if (!account.rows[0]) {
    console.error(`[Organization fees] fee income account ${incomeAccountId} is not an active UGX account; no fee charged`);
    return null;
  }
  return { rule, incomeAccountId };
}

/** Fee calculation for one movement (null setup -> all zero). */
export function feeCalculationFor(setup, { direction, amountMinor, marzpayFeeMinor = 0 }) {
  return calculateLayeredFees({
    direction, amountMinor, marzpayFeeMinor,
    organizationRule: setup?.rule || null,
  });
}

/**
 * Post the organization fee as its own 'fee' transaction:
 *   DEBIT member account, CREDIT fee income account.
 * Returns the fee transaction id, or null when the fee is 0.
 * Transactions are immutable, so the parent deposit/withdrawal must already
 * carry the fee in its metadata (organizationFeeMetadata) when it is created.
 */
export async function postOrganizationFee(client, {
  direction, memberAccountId, feeMinor, incomeAccountId, parentTransactionId,
  reference, userId, calculation, paymentMethod,
}) {
  const fee = Number(feeMinor);
  if (!fee) return null;
  if (!Number.isSafeInteger(fee) || fee < 0) throw new Error('Organization fee must be a whole UGX amount');
  if (!incomeAccountId) throw new Error('Organization fee income account is required');
  const description = direction === 'deposit' ? 'Organization deposit fee' : 'Organization withdrawal fee';
  const metadata = {
    fee_layer: 'organization',
    fee_direction: direction,
    charge_for_transaction_id: parentTransactionId || null,
    payment_method: paymentMethod || null,
    calculation: calculation || null,
    reason: description,
  };
  const transaction = await client.query(
    `INSERT INTO transactions
       (description, transaction_type, reference, metadata, reason, principal_minor, transaction_charges_minor, created_by)
     VALUES ($1, 'fee', $2, $3::jsonb, $4, $5, $5, $6)
     RETURNING id`,
    [description, reference ? `${reference}-FEE` : null, JSON.stringify(metadata), description, fee, userId || null]
  );
  const transactionId = transaction.rows[0].id;
  await client.query(
    `INSERT INTO ledger_entries (transaction_id, member_account_id, entry_type, amount, currency, description)
     VALUES ($1, $2, 'DEBIT', $3, 'UGX', $4)`,
    [transactionId, memberAccountId, fee, description]
  );
  await client.query(
    `INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, currency, description)
     VALUES ($1, $2, 'CREDIT', $3, 'UGX', $4)`,
    [transactionId, incomeAccountId, fee, description]
  );
  // Company ledger: fee income increases the income account's balance.
  await client.query(
    `INSERT INTO ledger (account_id, amount, currency, source_type, source_id, description, entry_date, created_by)
     VALUES ($1, $2, 'UGX', 'fee', $3, $4, CURRENT_DATE, $5)`,
    [incomeAccountId, fee, transactionId, description, userId || null]
  );
  return transactionId;
}

/**
 * Fields to merge into the deposit/withdrawal transaction's metadata when it
 * is created, and the charges total for its receipt.
 */
export function organizationFeeMetadata(calculation) {
  if (!calculation || !calculation.organization_fee_minor) return {};
  return {
    organization_fee_minor: calculation.organization_fee_minor,
    fee_layers: calculation.layers,
    ...(calculation.direction === 'deposit'
      ? { member_net_minor: calculation.member_net_minor }
      : { member_total_debit_minor: calculation.member_total_debit_minor }),
  };
}

export function chargesWithOrganizationFee(existingChargesMinor, calculation) {
  const fee = Number(calculation?.organization_fee_minor || 0);
  const existing = Number.isSafeInteger(Number(existingChargesMinor)) && existingChargesMinor !== null ? Number(existingChargesMinor) : null;
  if (!fee) return existing;
  return (existing || 0) + fee;
}
