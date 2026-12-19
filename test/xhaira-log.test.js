import test from 'node:test';
import assert from 'node:assert/strict';
import { redact, sessionRef, logEvent } from '../src/lib/xhaira-log.js';

const SESSION = '0b7c6a3e-8f1d-4b5a-9c2e-1d3f5a7b9c0d';

test('sessionRef is short, stable and does not contain the session id', () => {
  const ref = sessionRef(SESSION);
  assert.equal(ref.length, 10);
  assert.equal(ref, sessionRef(SESSION));
  assert.ok(!SESSION.includes(ref));
  assert.equal(sessionRef(null), null);
});

test('secret-looking fields are redacted', () => {
  const out = redact({ sessionId: SESSION, session_id: SESSION, token: 't', cookie: 'c', password: 'p', userId: 'u1', sessionRef: 'abc' });
  assert.equal(out.sessionId, '[redacted]');
  assert.equal(out.session_id, '[redacted]');
  assert.equal(out.token, '[redacted]');
  assert.equal(out.cookie, '[redacted]');
  assert.equal(out.password, '[redacted]');
  assert.equal(out.userId, 'u1');
  assert.equal(out.sessionRef, 'abc');
});

test('logEvent writes one JSON line without the raw session id', () => {
  const lines = [];
  const original = console.info;
  console.info = (line) => lines.push(line);
  try {
    logEvent('info', 'auth.session_rejected', { sessionId: SESSION, reason: 'idle_timeout' });
  } finally {
    console.info = original;
  }
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes(SESSION));
  assert.deepEqual(JSON.parse(lines[0]), { level: 'info', event: 'auth.session_rejected', sessionId: '[redacted]', reason: 'idle_timeout' });
});
