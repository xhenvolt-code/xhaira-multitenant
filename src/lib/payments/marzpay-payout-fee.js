/**
 * MarzPay payout (send-money) fee.
 *
 * MarzPay charges a flat fee per payout and debits it from the wallet, but its
 * send-money replies and callbacks do not report it. Unless MarzPay reports a
 * fee, Xhaira uses this price list (MarzPay public pricing, Uganda), which an
 * organization can update in Settings if its MarzPay rates differ.
 */
import { calculateRuleFee, normalizeFeeRule } from '../fees/organization-fees.js';

export const MARZPAY_PAYOUT_FEE_KEY = 'payments.marzpay.disbursement_fee_rule';

export const DEFAULT_MARZPAY_PAYOUT_FEE_RULE = Object.freeze(normalizeFeeRule({
  version: 1,
  enabled: true,
  type: 'tiered',
  tiers: [
    { up_to_minor: 50000, fee_minor: 1000 },
    { up_to_minor: 300000, fee_minor: 1500 },
    { up_to_minor: 750000, fee_minor: 2800 },
    { up_to_minor: null, fee_minor: 5000 },
  ],
}));

/** A stored rule, or the MarzPay default when none is set or it is invalid. Always charged. */
export function resolveMarzpayPayoutFeeRule(stored) {
  if (stored == null) return DEFAULT_MARZPAY_PAYOUT_FEE_RULE;
  try {
    return { ...normalizeFeeRule(stored), enabled: true };
  } catch {
    return DEFAULT_MARZPAY_PAYOUT_FEE_RULE;
  }
}

export function marzpayPayoutFeeFor(amountMinor, rule = DEFAULT_MARZPAY_PAYOUT_FEE_RULE) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return 0;
  return calculateRuleFee({ ...rule, enabled: true }, amountMinor);
}

/**
 * The fee to post when a payout completes: MarzPay's own figure when it reports
 * one, else the fee fixed when the payout was requested, else the price list.
 */
export function payoutFeeToPost({ providerFeeMinor, fixedFeeMinor, amountMinor, rule }) {
  if (Number.isSafeInteger(providerFeeMinor) && providerFeeMinor > 0) return { feeMinor: providerFeeMinor, source: 'provider' };
  const fixed = Number(fixedFeeMinor);
  if (fixedFeeMinor != null && Number.isSafeInteger(fixed) && fixed >= 0) return { feeMinor: fixed, source: 'price_list_at_request' };
  return { feeMinor: marzpayPayoutFeeFor(amountMinor, rule), source: 'price_list' };
}

/** Reads the organization's payout fee rule with the caller's client (org context set). */
export async function loadMarzpayPayoutFeeRule(client) {
  const result = await client.query(
    `SELECT config_value FROM sacco_configurations
      WHERE organization_id = public.current_organization_id() AND config_key = $1
      LIMIT 1`,
    [MARZPAY_PAYOUT_FEE_KEY]
  );
  return resolveMarzpayPayoutFeeRule(result.rows[0]?.config_value ?? null);
}

/**
 * Posts the payout fee as its own 'fee' transaction that reduces the MarzPay
 * wallet (settlement) account. Uses the caller's client and transaction.
 */
export async function postMarzpayPayoutFee(client, {
  feeMinor, settlementAccountId, parentTransactionId, reference, paymentIntentId,
  providerUuid, userId, organizationScope, source,
}) {
  if (!Number.isSafeInteger(feeMinor) || feeMinor <= 0) return null;
  const metadata = {
    provider: 'marzpay',
    fee_kind: 'marzpay_payout',
    fee_source: source || null,
    charge_for_transaction_id: parentTransactionId,
    payment_intent_id: paymentIntentId || null,
    provider_uuid: providerUuid || null,
    account_id: settlementAccountId,
    payment_method: 'mobile_money',
    ...(organizationScope ? { transaction_scope: 'organization', transaction_type: 'fee' } : {}),
  };
  const transaction = await client.query(
    `INSERT INTO transactions (description, transaction_type, reference, metadata, reason, principal_minor, created_by)
     VALUES ($1, 'fee', $2, $3::jsonb, $4, $5, $6)
     RETURNING id`,
    ['MarzPay payout charge', `${reference}-MPFEE`, JSON.stringify(metadata), 'MarzPay payout charge', feeMinor, userId]
  );
  const feeTransactionId = transaction.rows[0].id;
  await client.query(
    `INSERT INTO ledger (organization_id, account_id, amount, currency, source_type, source_id,
                         description, category, entry_date, metadata, created_by)
     VALUES (public.current_organization_id(), $1, $2, 'UGX', 'fee', $3, $4, 'fees', CURRENT_DATE, $5::jsonb, $6)`,
    [settlementAccountId, -feeMinor, feeTransactionId, 'MarzPay payout charge', JSON.stringify(metadata), userId]
  );
  return feeTransactionId;
}
