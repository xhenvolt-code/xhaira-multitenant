import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlatformMoneyRequest } from '../src/lib/platform/money-request.js';

const base = {
  action: 'withdrawal', organization_id: 'dee36382-d2be-4a93-bfaf-c1b388621623', account_id: '596fa505-3808-4fb8-b2b0-64ada3d8f364',
  method: 'marzpay', amount: '5000', person: 'Test Person', phone: '0700000000', reason: 'Test', confirmed: true,
};
const KEY = 'key-12345678';

test('a complete, confirmed request is accepted', () => {
  const { error, value } = parsePlatformMoneyRequest(base, KEY);
  assert.equal(error, undefined);
  assert.equal(value.amount, '5000');
  assert.equal(value.idempotencyKey, KEY);
});

test('money never moves without confirmation, a valid key, amount or reason', () => {
  for (const [patch, key] of [
    [{ confirmed: 'yes' }, KEY], [{}, null], [{}, 'short'], [{ amount: '0' }, KEY], [{ amount: '-5' }, KEY],
    [{ amount: '1e9' }, KEY], [{ amount: '10.50' }, KEY], [{ reason: ' ' }, KEY], [{ phone: '' }, KEY], [{ person: '' }, KEY],
    [{ action: 'transfer' }, KEY], [{ method: 'crypto' }, KEY], [{ organization_id: 'x' }, KEY], [{ account_id: null }, KEY],
  ]) assert.ok(parsePlatformMoneyRequest({ ...base, ...patch }, key).error, JSON.stringify(patch));
});

test('the fingerprint changes with any money detail', () => {
  const print = (patch) => parsePlatformMoneyRequest({ ...base, ...patch }, KEY).value.fingerprint;
  assert.equal(print({}), print({}));
  for (const patch of [{ amount: '5001' }, { phone: '0700000001' }, { person: 'Other' }, { action: 'deposit' }]) assert.notEqual(print({}), print(patch));
});
