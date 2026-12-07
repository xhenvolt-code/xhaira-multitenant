import test from 'node:test';
import assert from 'node:assert/strict';
import { getFinancialDocumentLabel } from '../src/lib/financial-document-labels.js';

test('financial documents are labelled according to their transaction purpose', () => {
  assert.equal(getFinancialDocumentLabel('deposit'), 'Deposit receipt');
  assert.equal(getFinancialDocumentLabel('deposit', { metadata: { classification: 'donation' } }), 'Donation receipt');
  assert.equal(getFinancialDocumentLabel('deposit', { metadata: { classification: 'membership fee' } }), 'Membership fee receipt');
  assert.equal(getFinancialDocumentLabel('loan_repayment'), 'Loan repayment receipt');
  assert.equal(getFinancialDocumentLabel('withdrawal'), 'Payment voucher');
  assert.equal(getFinancialDocumentLabel('withdrawal', { description: 'Payroll credit: monthly salary' }), 'Payroll payment voucher');
  assert.equal(getFinancialDocumentLabel('withdrawal', { metadata: { classification: 'expense' } }), 'Expense payment voucher');
  assert.equal(getFinancialDocumentLabel('withdrawal', { metadata: { payment_method: 'mobile_money' } }), 'Mobile money payment voucher');
  assert.equal(getFinancialDocumentLabel('loan_disbursement'), 'Loan disbursement advice');
  assert.equal(getFinancialDocumentLabel('transfer'), 'Transfer confirmation');
  assert.equal(getFinancialDocumentLabel('transfer_in'), 'Transfer confirmation');
  assert.equal(getFinancialDocumentLabel('transfer_out'), 'Transfer confirmation');
  assert.equal(getFinancialDocumentLabel('interest'), 'Interest credit advice');
  assert.equal(getFinancialDocumentLabel('fee'), 'Fee posting advice');
  assert.equal(getFinancialDocumentLabel('adjustment', { description: 'Share purchase: 10 units' }), 'Share purchase advice');
  assert.equal(getFinancialDocumentLabel('adjustment', { description: 'Dividend: 2026' }), 'Dividend credit advice');
  assert.equal(getFinancialDocumentLabel('adjustment'), 'Journal voucher');
});

test('unknown transaction types use a neutral document label', () => {
  assert.equal(getFinancialDocumentLabel('unclassified_event'), 'Transaction record');
});
