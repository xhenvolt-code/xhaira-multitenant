import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MARZPAY_PAYOUT_FEE_RULE, marzpayPayoutFeeFor, payoutFeeToPost, resolveMarzpayPayoutFeeRule,
} from '../src/lib/payments/marzpay-payout-fee.js';

test('MarzPay published Uganda payout prices', () => {
  assert.equal(marzpayPayoutFeeFor(500), 1000);
  assert.equal(marzpayPayoutFeeFor(11000), 1000);
  assert.equal(marzpayPayoutFeeFor(50000), 1000);
  assert.equal(marzpayPayoutFeeFor(50001), 1500);
  assert.equal(marzpayPayoutFeeFor(300000), 1500);
  assert.equal(marzpayPayoutFeeFor(300001), 2800);
  assert.equal(marzpayPayoutFeeFor(750001), 5000);
  assert.equal(marzpayPayoutFeeFor(5000000), 5000);
  assert.equal(marzpayPayoutFeeFor(0), 0);
});

test('a missing or invalid stored rule falls back to the MarzPay price list and can never be switched off', () => {
  assert.equal(resolveMarzpayPayoutFeeRule(null), DEFAULT_MARZPAY_PAYOUT_FEE_RULE);
  assert.equal(resolveMarzpayPayoutFeeRule({ type: 'nonsense' }), DEFAULT_MARZPAY_PAYOUT_FEE_RULE);
  const custom = resolveMarzpayPayoutFeeRule({ version: 1, enabled: false, type: 'tiered', tiers: [{ up_to_minor: null, fee_minor: 800 }] });
  assert.equal(custom.enabled, true);
  assert.equal(marzpayPayoutFeeFor(11000, custom), 800);
});

test('fee to post: MarzPay figure first, then the fee fixed at request, then the price list', () => {
  assert.deepEqual(payoutFeeToPost({ providerFeeMinor: 900, fixedFeeMinor: 1000, amountMinor: 11000 }), { feeMinor: 900, source: 'provider' });
  assert.deepEqual(payoutFeeToPost({ providerFeeMinor: 0, fixedFeeMinor: 1000, amountMinor: 11000 }), { feeMinor: 1000, source: 'price_list_at_request' });
  assert.deepEqual(payoutFeeToPost({ providerFeeMinor: null, fixedFeeMinor: null, amountMinor: 60000 }), { feeMinor: 1500, source: 'price_list' });
});
