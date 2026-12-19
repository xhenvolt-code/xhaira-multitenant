import test from 'node:test';
import assert from 'node:assert/strict';
import { nextSessionStatus, retryDelayMs, isTransientStatus } from '../src/lib/xhaira-session-status.js';

test('only a real 401 means logged out', () => {
  assert.equal(nextSessionStatus({ httpStatus: 200 }), 'ready');
  assert.equal(nextSessionStatus({ httpStatus: 401 }), 'unauthenticated');
  assert.equal(nextSessionStatus({ httpStatus: 503 }), 'error', 'outage is not a logout');
  assert.equal(nextSessionStatus({ httpStatus: 500 }), 'error');
  assert.equal(nextSessionStatus({ networkError: true }), 'error', 'flaky mobile network is not a logout');
});

test('backoff doubles and is capped at 30s', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(retryDelayMs), [1000, 2000, 4000, 8000, 16000]);
  assert.equal(retryDelayMs(10), 30000);
  assert.equal(retryDelayMs(0), 1000);
});

test('transient statuses', () => {
  assert.ok(isTransientStatus(503));
  assert.ok(!isTransientStatus(401));
  assert.ok(!isTransientStatus(500));
});
