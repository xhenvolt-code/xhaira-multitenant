import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateLayeredFees, calculateRuleFee, describeFeeRule, normalizeFeeRule, readFeeRule,
} from '../src/lib/fees/organization-fees.js';

const pct = (bp, extra = {}) => normalizeFeeRule({ enabled: true, type: 'percentage', basis_points: bp, ...extra });
const tiered = (tiers, extra = {}) => normalizeFeeRule({ enabled: true, type: 'tiered', tiers, ...extra });

test('worked deposit example: MarzPay 3% payer surcharge, then 1.5% organization fee', () => {
  // Member asks to deposit UGX 100,000 by mobile money. MarzPay collects
  // 103,000 (3% payer surcharge), so 100,000 is credited. The organization
  // then charges 1.5% of the credited 100,000.
  const result = calculateLayeredFees({
    direction: 'deposit', amountMinor: 100000, marzpayFeeMinor: 3000, organizationRule: pct(150),
  });
  assert.deepEqual(result.layers, [
    { layer: 'marzpay', fee_minor: 3000 },
    { layer: 'organization', fee_minor: 1500 },
    { layer: 'platform', fee_minor: 0 },
  ]);
  assert.equal(result.member_net_minor, 98500);
});

test('withdrawal fee is charged on top of the payout', () => {
  const result = calculateLayeredFees({ direction: 'withdrawal', amountMinor: 200000, organizationRule: pct(100) });
  assert.equal(result.organization_fee_minor, 2000);
  assert.equal(result.member_total_debit_minor, 202000);
});

test('percentage rounds half up to whole shillings', () => {
  assert.equal(calculateRuleFee(pct(150), 1033), 15); // 15.495 -> 15
  assert.equal(calculateRuleFee(pct(150), 1034), 16); // 15.51 -> 16
  assert.equal(calculateRuleFee(pct(50), 100), 1);    // 0.5 -> 1
});

test('min and max caps apply', () => {
  assert.equal(calculateRuleFee(pct(100, { min_minor: 500 }), 10000), 500);
  assert.equal(calculateRuleFee(pct(100, { max_minor: 5000 }), 10_000_000), 5000);
});

test('flat tiered fees pick the first tier that covers the amount', () => {
  const rule = tiered([
    { up_to_minor: 50000, fee_minor: 500 },
    { up_to_minor: 500000, fee_minor: 1500 },
    { up_to_minor: null, fee_minor: 3000 },
  ]);
  assert.equal(calculateRuleFee(rule, 50000), 500);
  assert.equal(calculateRuleFee(rule, 50001), 1500);
  assert.equal(calculateRuleFee(rule, 9_000_000), 3000);
});

test('a deposit fee never exceeds the deposit', () => {
  const result = calculateLayeredFees({ direction: 'deposit', amountMinor: 300, organizationRule: pct(100, { min_minor: 1000 }) });
  assert.equal(result.organization_fee_minor, 300);
  assert.equal(result.member_net_minor, 0);
});

test('disabled, missing or invalid rules charge nothing', () => {
  assert.equal(readFeeRule(null), null);
  assert.equal(readFeeRule({ version: 1, enabled: false, type: 'percentage', basis_points: 100 }), null);
  assert.equal(readFeeRule({ version: 1, enabled: true, type: 'percentage', basis_points: 20000 }), null);
  assert.equal(calculateLayeredFees({ direction: 'withdrawal', amountMinor: 1000 }).organization_fee_minor, 0);
});

test('rule validation rejects bad input', () => {
  assert.throws(() => normalizeFeeRule({ enabled: true, type: 'flat' }), TypeError);
  assert.throws(() => pct(100, { min_minor: 900, max_minor: 100 }), TypeError);
  assert.throws(() => tiered([{ up_to_minor: null, fee_minor: 1 }, { up_to_minor: 5, fee_minor: 2 }]), TypeError);
  assert.throws(() => tiered([{ up_to_minor: 100, fee_minor: 1 }, { up_to_minor: 50, fee_minor: 2 }]), TypeError);
  assert.throws(() => pct(100, { min_minor: 1.5 }), TypeError);
});

test('descriptions read naturally', () => {
  assert.equal(describeFeeRule(pct(150, { max_minor: 5000 })), '1.5% (max UGX 5,000)');
  assert.equal(describeFeeRule(tiered([{ up_to_minor: 50000, fee_minor: 500 }, { up_to_minor: null, fee_minor: 2000 }])),
    'up to UGX 50,000: UGX 500; above UGX 50,000: UGX 2,000');
});

// ── Ledger posting (fake client) ────────────────────────────────────────────
import { chargesWithOrganizationFee, organizationFeeMetadata, postOrganizationFee } from '../src/lib/fees/organization-fee-ledger.js';

function fakeClient() {
  const calls = [];
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('INSERT INTO transactions')) return { rows: [{ id: 'fee-tx' }] };
      return { rows: [] };
    },
  };
}

test('a fee posts one balanced fee transaction: member DEBIT, income CREDIT, income ledger +fee', async () => {
  const client = fakeClient();
  const id = await postOrganizationFee(client, {
    direction: 'withdrawal', memberAccountId: 'member-1', feeMinor: 2000, incomeAccountId: 'income-1',
    parentTransactionId: 'parent-1', reference: 'RCP-1', userId: 'user-1',
  });
  assert.equal(id, 'fee-tx');
  const [tx, debit, credit, ledger] = client.calls;
  assert.match(tx.sql, /'fee'/);
  assert.match(debit.sql, /member_account_id, entry_type/);
  assert.deepEqual(debit.params.slice(1, 3), ['member-1', 2000]);
  assert.match(debit.sql, /'DEBIT'/);
  assert.deepEqual(credit.params.slice(1, 3), ['income-1', 2000]);
  assert.match(credit.sql, /'CREDIT'/);
  assert.deepEqual(ledger.params.slice(0, 2), ['income-1', 2000]);
  assert.equal(client.calls.length, 4);
  assert.equal(JSON.parse(tx.params[2]).charge_for_transaction_id, 'parent-1');
});

test('a zero fee posts nothing', async () => {
  const client = fakeClient();
  assert.equal(await postOrganizationFee(client, { direction: 'deposit', memberAccountId: 'm', feeMinor: 0 }), null);
  assert.equal(client.calls.length, 0);
});

test('parent transaction carries the fee breakdown and the combined charges', () => {
  const calc = calculateLayeredFees({ direction: 'deposit', amountMinor: 100000, marzpayFeeMinor: 3000, organizationRule: pct(150) });
  assert.equal(organizationFeeMetadata(calc).organization_fee_minor, 1500);
  assert.equal(organizationFeeMetadata(calc).member_net_minor, 98500);
  assert.equal(chargesWithOrganizationFee(3000, calc), 4500);
  assert.equal(chargesWithOrganizationFee(null, calc), 1500);
  assert.equal(chargesWithOrganizationFee(null, null), null);
  assert.deepEqual(organizationFeeMetadata(null), {});
});
