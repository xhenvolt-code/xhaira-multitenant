import test from 'node:test';
import assert from 'node:assert/strict';
import { createTemporaryPassword, passwordResetBlock } from '../src/lib/temporary-password.js';
import { passwordProblem } from '../src/lib/password-rules.js';

test('temporary passwords are valid, readable and different', () => {
  const made = Array.from({ length: 500 }, createTemporaryPassword);
  assert.equal(new Set(made).size, made.length);
  for (const password of made) {
    assert.equal(passwordProblem(password), null);
    assert.match(password, /^[A-HJ-NP-Za-km-z2-9]{5}(-[A-HJ-NP-Za-km-z2-9]{5}){2}$/);
  }
});

test('only someone who outranks the user can reset their password', () => {
  const base = { actorId: 'a', actorIsSuperadmin: false, actorAuthority: 60, targetId: 'b', targetIsSuperadmin: false, targetAuthority: 50 };
  assert.equal(passwordResetBlock(base), null);
  assert.equal(passwordResetBlock({ ...base, actorIsSuperadmin: true, actorAuthority: 10 }), null);
  assert.match(passwordResetBlock({ ...base, targetAuthority: 60 }), /lower authority/);
  assert.match(passwordResetBlock({ ...base, targetAuthority: 90 }), /lower authority/);
  assert.match(passwordResetBlock({ ...base, targetIsSuperadmin: true, actorIsSuperadmin: true }), /Xhaira support/);
  assert.match(passwordResetBlock({ ...base, targetId: 'a' }), /Settings/);
});
