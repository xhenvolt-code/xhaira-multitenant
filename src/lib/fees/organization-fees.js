/**
 * Xhaira organization deposit and withdrawal fees (pure, no database).
 *
 * Layer order (approved design): MarzPay fee -> organization fee -> platform fee.
 *   Deposit:    MarzPay's payer surcharge is settled first; the member's
 *               credited amount is the base for the organization fee, which
 *               is deducted from that credit.
 *   Withdrawal: the organization fee is charged to the member account on top
 *               of the amount paid out.
 * The platform layer is reserved for Phase 6 and is 0 until configured.
 *
 * Amounts are UGX minor units (whole shillings), integers only.
 *
 * Rule (stored in sacco_configurations as fees.organization.<direction>_rule):
 *   { version: 1, enabled: true,
 *     type: 'percentage', basis_points: 150,            // 1.5 %
 *     -- or --
 *     type: 'tiered', tiers: [ { up_to_minor: 50000, fee_minor: 500 },
 *                              { up_to_minor: null,  fee_minor: 2000 } ],
 *     min_minor: 0 | null, max_minor: 5000 | null }
 */

export const ORGANIZATION_FEE_KEYS = Object.freeze({
  deposit: 'fees.organization.deposit_rule',
  withdrawal: 'fees.organization.withdrawal_rule',
  incomeAccount: 'fees.organization.income_account',
});

const MAX_MINOR = 1_000_000_000_000; // 1 trillion UGX: guards against typos

function wholeMinor(value, field, { allowNull = false } = {}) {
  if (value === null || value === undefined || value === '') {
    if (allowNull) return null;
    throw new TypeError(`${field} is required`);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > MAX_MINOR) {
    throw new TypeError(`${field} must be a whole UGX amount of 0 or more`);
  }
  return number;
}

/** Validate and normalize a rule from the settings screen. Throws TypeError. */
export function normalizeFeeRule(input) {
  if (!input || typeof input !== 'object') throw new TypeError('Fee rule is required');
  const enabled = input.enabled === true;
  const type = input.type;
  if (!['percentage', 'tiered'].includes(type)) throw new TypeError('Fee type must be percentage or tiered');
  const min = wholeMinor(input.min_minor, 'Minimum fee', { allowNull: true });
  const max = wholeMinor(input.max_minor, 'Maximum fee', { allowNull: true });
  if (min !== null && max !== null && min > max) throw new TypeError('Minimum fee cannot be more than the maximum fee');
  const rule = { version: 1, enabled, type, min_minor: min, max_minor: max };

  if (type === 'percentage') {
    const bp = Number(input.basis_points);
    if (!Number.isInteger(bp) || bp < 0 || bp > 10000) {
      throw new TypeError('Percentage must be between 0% and 100% (at most two decimals)');
    }
    rule.basis_points = bp;
  } else {
    if (!Array.isArray(input.tiers) || input.tiers.length === 0 || input.tiers.length > 50) {
      throw new TypeError('Add between 1 and 50 fee tiers');
    }
    const tiers = input.tiers.map((tier, index) => ({
      up_to_minor: wholeMinor(tier?.up_to_minor, `Tier ${index + 1} upper limit`, { allowNull: true }),
      fee_minor: wholeMinor(tier?.fee_minor, `Tier ${index + 1} fee`),
    }));
    tiers.forEach((tier, index) => {
      const last = index === tiers.length - 1;
      if (tier.up_to_minor === null && !last) throw new TypeError('Only the last tier can have no upper limit');
      if (index > 0 && tier.up_to_minor !== null && tier.up_to_minor <= tiers[index - 1].up_to_minor) {
        throw new TypeError('Tier upper limits must increase from one tier to the next');
      }
    });
    rule.tiers = tiers;
  }
  return rule;
}

/** A stored rule, or null if it is missing, disabled or invalid (no fee). */
export function readFeeRule(stored) {
  if (!stored || stored.version !== 1 || stored.enabled !== true) return null;
  try {
    return normalizeFeeRule(stored);
  } catch {
    return null;
  }
}

/** Organization fee for an amount under a rule. 0 when there is no rule. */
export function calculateRuleFee(rule, baseMinor) {
  const base = wholeMinor(baseMinor, 'Amount');
  if (!rule || base === 0) return 0;
  let fee;
  if (rule.type === 'percentage') {
    // Round half up to the nearest shilling, in integers (no float drift).
    fee = Math.floor((base * rule.basis_points + 5000) / 10000);
  } else {
    const tier = rule.tiers.find((candidate) => candidate.up_to_minor === null || base <= candidate.up_to_minor);
    fee = tier ? tier.fee_minor : rule.tiers[rule.tiers.length - 1].fee_minor;
  }
  if (rule.min_minor !== null && rule.min_minor !== undefined) fee = Math.max(fee, rule.min_minor);
  if (rule.max_minor !== null && rule.max_minor !== undefined) fee = Math.min(fee, rule.max_minor);
  return fee;
}

/**
 * Layered fees for one deposit or withdrawal.
 *   direction:        'deposit' | 'withdrawal'
 *   amountMinor:      deposit: amount credited after the MarzPay fee
 *                     withdrawal: amount paid out to the member
 *   marzpayFeeMinor:  MarzPay's fee (informational; already settled)
 *   organizationRule: readFeeRule(...) result or null
 *   platformRule:     reserved for Phase 6 (null today)
 * Returns every layer plus what the member account moves by.
 */
export function calculateLayeredFees({ direction, amountMinor, marzpayFeeMinor = 0, organizationRule = null, platformRule = null }) {
  if (!['deposit', 'withdrawal'].includes(direction)) throw new TypeError('direction must be deposit or withdrawal');
  const amount = wholeMinor(amountMinor, 'Amount');
  const marzpay = wholeMinor(marzpayFeeMinor || 0, 'MarzPay fee');
  let organization = calculateRuleFee(organizationRule, amount);
  // A deposit fee can never take more than the deposit itself.
  if (direction === 'deposit') organization = Math.min(organization, amount);
  const platformBase = direction === 'deposit' ? amount - organization : amount;
  let platform = calculateRuleFee(platformRule, platformBase);
  if (direction === 'deposit') platform = Math.min(platform, platformBase);
  return {
    direction,
    amount_minor: amount,
    layers: [
      { layer: 'marzpay', fee_minor: marzpay },
      { layer: 'organization', fee_minor: organization },
      { layer: 'platform', fee_minor: platform },
    ],
    marzpay_fee_minor: marzpay,
    organization_fee_minor: organization,
    platform_fee_minor: platform,
    // Deposit: member keeps amount - org - platform. Withdrawal: member pays amount + org + platform.
    member_net_minor: direction === 'deposit' ? amount - organization - platform : null,
    member_total_debit_minor: direction === 'withdrawal' ? amount + organization + platform : null,
  };
}

/** Human summary for receipts and the settings preview. */
export function describeFeeRule(rule) {
  if (!rule) return 'No fee';
  const caps = [
    rule.min_minor !== null && rule.min_minor !== undefined ? `min UGX ${rule.min_minor.toLocaleString('en-US')}` : null,
    rule.max_minor !== null && rule.max_minor !== undefined ? `max UGX ${rule.max_minor.toLocaleString('en-US')}` : null,
  ].filter(Boolean).join(', ');
  const body = rule.type === 'percentage'
    ? `${(rule.basis_points / 100).toFixed(2).replace(/\.?0+$/, '')}%`
    : rule.tiers.map((tier, index) => {
      const limit = tier.up_to_minor === null
        ? (index === 0 ? 'any amount' : `above UGX ${rule.tiers[index - 1].up_to_minor.toLocaleString('en-US')}`)
        : `up to UGX ${tier.up_to_minor.toLocaleString('en-US')}`;
      return `${limit}: UGX ${tier.fee_minor.toLocaleString('en-US')}`;
    }).join('; ');
  return caps ? `${body} (${caps})` : body;
}
