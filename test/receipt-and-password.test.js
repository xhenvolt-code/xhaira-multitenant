import test from 'node:test';
import assert from 'node:assert/strict';
import { receiptTotal } from '../src/lib/receipts/receipt-total.js';
import { changePasswordProblem, passwordProblem } from '../src/lib/password-rules.js';

const line = (entry_type, amount) => ({ entry_type, amount, currency: 'UGX' });

test('an organization deposit receipt totals its single credit line', () => {
  assert.deepEqual(receiptTotal([line('CREDIT', '450000.00')]), { total: 450000, currency: 'UGX' });
});

test('withdrawals, member entries and transfers keep their totals', () => {
  assert.equal(receiptTotal([line('DEBIT', '-6000')]).total, 6000);
  assert.equal(receiptTotal([line('DEBIT', 80000), line('CREDIT', 80000)]).total, 80000);
  assert.equal(receiptTotal([line('OUT', -500), line('IN', 500)], { isTransfer: true }).total, 500);
  assert.equal(receiptTotal([line('IN', 700)]).total, 700);
  assert.equal(receiptTotal([]).total, 0);
});

test('password rules', () => {
  assert.equal(passwordProblem('Goodpass1'), null);
  for (const bad of ['', null, 'Short1', 'nocapital1', 'NoNumberHere', `A1${'x'.repeat(71)}`]) assert.ok(passwordProblem(bad), String(bad));
  assert.match(changePasswordProblem({ newPassword: 'Goodpass1' }), /current password/);
  assert.match(changePasswordProblem({ currentPassword: 'Goodpass1', newPassword: 'Goodpass1' }), /different/);
  assert.equal(changePasswordProblem({ currentPassword: 'old', newPassword: 'Goodpass1' }), null);
});
