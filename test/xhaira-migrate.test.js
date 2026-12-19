import test from 'node:test';
import assert from 'node:assert/strict';
import { listMigrationFiles, migrationNumber, pendingMigrations } from '../scripts/xhaira-migrate.mjs';

test('migration numbers sort numerically, not lexically', () => {
  assert.equal(migrationNumber('1002_xhaira_report_views.sql'), 1002);
  assert.ok(migrationNumber('200_x.sql') < migrationNumber('1001_y.sql'));
});

test('real migrations folder excludes .down.sql and is ordered', () => {
  const files = listMigrationFiles();
  assert.ok(files.includes('1002_xhaira_report_views.sql'));
  assert.ok(files.every((f) => !f.endsWith('.down.sql')));
  for (let i = 1; i < files.length; i++) {
    assert.ok(migrationNumber(files[i - 1]) <= migrationNumber(files[i]));
  }
});

test('pending lists only files not recorded', () => {
  assert.deepEqual(
    pendingMigrations(['1001_a.sql', '1002_b.sql', '1003_c.sql'], ['1001_a.sql', '1003_c.sql']),
    ['1002_b.sql']
  );
});
