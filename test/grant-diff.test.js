import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDiff, diffIds, effectiveDiff, isEmptyDiff, parseGrantDiff } from '../src/lib/authz/grant-diff.js';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const fifty = Array.from({ length: 50 }, (_, i) => id(i + 1));

test('50 + grant 1 = 51', () => {
  const after = applyDiff(fifty, { grant: [id(51)], revoke: [] });
  assert.equal(after.length, 51);
  assert.ok(fifty.every((p) => after.includes(p)));
});

test('50 - revoke 1 = 49', () => {
  const after = applyDiff(fifty, { grant: [], revoke: [id(7)] });
  assert.equal(after.length, 49);
  assert.equal(after.includes(id(7)), false);
});

test('a screen that only loaded 1 permission cannot wipe the other 49', () => {
  // Old bug: the page failed to load the role's 50 grants, showed 1, saved [1].
  // The diff from what that screen saw to what it sends is empty.
  const seen = [id(1)];
  const diff = diffIds(seen, seen);
  assert.ok(isEmptyDiff(diff));
  assert.equal(applyDiff(fifty, diff).length, 50);
});

test('two editors working at once both keep their change', () => {
  const editorA = diffIds(fifty, [...fifty, id(51)]);
  const editorB = diffIds(fifty, fifty.filter((p) => p !== id(3)).concat(id(52)));
  let stored = applyDiff(fifty, editorA);
  stored = applyDiff(stored, editorB);
  assert.equal(stored.length, 51); // 50 + 51 + 52 - 3
  assert.ok(stored.includes(id(51)) && stored.includes(id(52)) && !stored.includes(id(3)));
  // Same result in the other order.
  const other = applyDiff(applyDiff(fifty, editorB), editorA);
  assert.deepEqual([...other].sort(), [...stored].sort());
});

test('effectiveDiff drops no-ops', () => {
  const diff = effectiveDiff(fifty, { grant: [id(1), id(60)], revoke: [id(2), id(70)] });
  assert.deepEqual(diff, { grant: [id(60)], revoke: [id(2)] });
});

test('parseGrantDiff validates and accepts add/remove aliases', () => {
  assert.equal(parseGrantDiff({ permission_ids: [] }), null);
  assert.deepEqual(parseGrantDiff({ grant: [id(1)] }), { grant: [id(1)], revoke: [] });
  assert.deepEqual(parseGrantDiff({ add: [id(1)], remove: [id(2)] }), { grant: [id(1)], revoke: [id(2)] });
  assert.throws(() => parseGrantDiff({ grant: ['nope'] }), TypeError);
  assert.throws(() => parseGrantDiff({ grant: [id(1)], revoke: [id(1)] }), TypeError);
});
