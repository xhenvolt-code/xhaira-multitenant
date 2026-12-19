import test from 'node:test';
import assert from 'node:assert/strict';
import { scopeClient, scopeStatement } from '../src/lib/xhaira-scoped-client.js';

const ORG = '11111111-2222-4333-8444-555555555555';

function fakeClient({ failOn } = {}) {
  const log = [];
  const client = {
    query: async (text) => {
      const sql = typeof text === 'string' ? text : text.text;
      log.push(sql);
      if (failOn && sql === failOn) throw Object.assign(new Error('boom'), { code: 'XX000' });
      return { rows: [{ sql }] };
    },
  };
  let released = null;
  const scoped = scopeClient(client, {
    role: 'xhaira_runtime',
    organizationId: ORG,
    releaseRaw: (err) => { released = { err }; },
  });
  return { scoped, log, released: () => released };
}

test('scope statement is transaction-local and rejects bad input', () => {
  const sql = scopeStatement('xhaira_runtime', ORG);
  assert.match(sql, /set_config\('role', 'xhaira_runtime', true\)/);
  assert.match(sql, new RegExp(`set_config\\('app.organization_id', '${ORG}', true\\)`));
  assert.throws(() => scopeStatement('xhaira_runtime', "x'; DROP TABLE users; --"));
  assert.throws(() => scopeStatement('bad role', ORG));
  assert.match(scopeStatement('xhaira_platform_runtime', ''), /'app.organization_id', '', true/);
});

test('plain statement runs in its own scoped transaction (pooler-safe)', async () => {
  const { scoped, log } = fakeClient();
  const result = await scoped.query('SELECT * FROM members');
  assert.deepEqual(result.rows, [{ sql: 'SELECT * FROM members' }]);
  assert.equal(log.length, 3);
  assert.match(log[0], /^BEGIN; SELECT set_config\('role'/);
  assert.equal(log[1], 'SELECT * FROM members');
  assert.equal(log[2], 'COMMIT');
  assert.ok(!log.some((s) => /SET ROLE|, false\)/.test(s)), 'no session-level settings');
});

test('failed plain statement rolls back and the client stays usable', async () => {
  const { scoped, log } = fakeClient({ failOn: 'SELECT broken' });
  await assert.rejects(scoped.query('SELECT broken'), /boom/);
  assert.equal(log.at(-1), 'ROLLBACK');
  await scoped.query('SELECT 1');
  assert.equal(log.at(-1), 'COMMIT');
});

test('caller BEGIN/COMMIT forms one scoped transaction with caller options', async () => {
  const { scoped, log } = fakeClient();
  await scoped.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
  await scoped.query('INSERT INTO a VALUES (1)');
  await scoped.query('INSERT INTO b VALUES (2)');
  await scoped.query('COMMIT');
  assert.deepEqual(log.slice(0, 1), ['BEGIN ISOLATION LEVEL SERIALIZABLE']);
  assert.match(log[1], /^SELECT set_config\('role'/);
  assert.deepEqual(log.slice(2), ['INSERT INTO a VALUES (1)', 'INSERT INTO b VALUES (2)', 'COMMIT']);
});

test('ROLLBACK TO SAVEPOINT does not end the caller transaction', async () => {
  const { scoped, log } = fakeClient();
  await scoped.query('BEGIN');
  await scoped.query('SAVEPOINT s1');
  await scoped.query('ROLLBACK TO SAVEPOINT s1');
  await scoped.query('SELECT 1');
  assert.equal(log.at(-1), 'SELECT 1', 'still inside caller transaction, no autocommit wrapper');
});

test('a pooled client reused by another organization never carries the old scope', async () => {
  const OTHER = '99999999-8888-4777-8666-555555555555';
  const log = [];
  const client = { query: async (sql) => { log.push(sql); return { rows: [] }; } };
  const first = scopeClient(client, { role: 'xhaira_runtime', organizationId: ORG, releaseRaw: () => {} });
  await first.query('SELECT 1');
  await first.release();
  // pg returns the same object on the next checkout
  const second = scopeClient(client, { role: 'xhaira_runtime', organizationId: OTHER, releaseRaw: () => {} });
  log.length = 0;
  await second.query('SELECT * FROM members');
  const scopes = log.filter((s) => s.includes('app.organization_id'));
  assert.equal(scopes.length, 1, 'exactly one scope statement, no nested wrapper');
  assert.ok(scopes[0].includes(OTHER));
  assert.ok(!log.some((s) => s.includes(ORG)), 'previous organization never applied');
  await second.release();
});

test('release restores the driver query even if never used', async () => {
  const client = { query: async () => ({ rows: [] }) };
  const original = client.query;
  const scoped = scopeClient(client, { role: 'xhaira_runtime', organizationId: ORG, releaseRaw: () => {} });
  assert.notEqual(client.query, original);
  await scoped.release();
  assert.equal(client.query, original);
});

test('release rolls back a transaction the caller left open', async () => {
  const { scoped, log, released } = fakeClient();
  await scoped.query('BEGIN');
  await scoped.query('UPDATE x SET y = 1');
  await scoped.release();
  assert.equal(log.at(-1), 'ROLLBACK');
  assert.deepEqual(released(), { err: undefined });
  await scoped.release(); // idempotent
});
