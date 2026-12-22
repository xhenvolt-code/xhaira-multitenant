import test from 'node:test';
import assert from 'node:assert/strict';
import { describeMoneyHistory } from '../src/lib/member-purge.js';

test('a member without money history can be deleted', () => {
  assert.equal(describeMoneyHistory({ transactions: 0, payments: 0, loans: 0, shares: 0, dividends: 0 }), null);
});

test('any money history is described so the member is kept', () => {
  assert.equal(describeMoneyHistory({ transactions: 9, payments: 1, loans: 0, shares: 0, dividends: 0 }), '9 transactions, 1 MarzPay payment');
  assert.equal(describeMoneyHistory({ transactions: 0, payments: 0, loans: 0, shares: 2, dividends: 0 }), '2 share records');
});
