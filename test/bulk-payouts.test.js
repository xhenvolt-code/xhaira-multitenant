import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUgandaMobile, prepareBulkPayout, recipientsFromSheet } from '../src/lib/payments/bulk-payouts.js';

test('Uganda mobile numbers in common forms', () => {
  assert.equal(normalizeUgandaMobile('0701 234 567'), '256701234567');
  assert.equal(normalizeUgandaMobile('+256 772-123456'), '256772123456');
  assert.equal(normalizeUgandaMobile('701234567'), '256701234567'); // Excel dropped the leading 0
  assert.equal(normalizeUgandaMobile(256701234567), '256701234567');
  assert.equal(normalizeUgandaMobile('0412345678'), null);
});

test('same amount for everyone, with MarzPay charges and totals', () => {
  const batch = prepareBulkPayout([
    { name: 'A', phone: '0701234567' }, { name: 'B', phone: '0772123456' },
  ], { defaultAmount: '60000' });
  assert.equal(batch.validCount, 2);
  assert.equal(batch.amountTotal, 120000);
  assert.equal(batch.chargeTotal, 3000); // 1,500 each for 50,001–300,000
  assert.equal(batch.grandTotal, 123000);
});

test('custom amounts win over the default; problems are reported per row', () => {
  const batch = prepareBulkPayout([
    { name: 'A', phone: '0701234567', amount: '11,000' },
    { name: '', phone: '0772123456', amount: '5000' },
    { name: 'C', phone: '0701234567', amount: '5000' },
    { name: 'D', phone: '0751234567', amount: '100' },
  ], { defaultAmount: '20000' });
  assert.equal(batch.rows[0].amount, 11000);
  assert.equal(batch.rows[0].charge, 1000);
  assert.deepEqual(batch.rows[1].errors, ['Name is missing']);
  assert.match(batch.rows[2].errors[0], /Same number as row 1/);
  assert.match(batch.rows[3].errors[0], /Minimum payout/);
  assert.equal(batch.validCount, 1);
  assert.equal(batch.grandTotal, 12000);
});

test('spreadsheet headings are found by name', () => {
  const sheet = [['Full Name', 'Phone Number', 'Amount (UGX)'], ['Joel', '0701234567', '11000'], ['', '', '']];
  const parsed = recipientsFromSheet(sheet);
  assert.equal(parsed.error, null);
  assert.equal(parsed.hasAmountColumn, true);
  assert.deepEqual(parsed.recipients, [{ name: 'Joel', phone: '0701234567', amount: '11000', source: 'import' }]);
  assert.match(recipientsFromSheet([['Who', 'What']]).error, /Name and Phone/);
});
