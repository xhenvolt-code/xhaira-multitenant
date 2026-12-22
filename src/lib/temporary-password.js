import { randomInt } from 'node:crypto';

// No 0/O, 1/l/I: the password is read out or copied by hand.
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';
const pick = (alphabet) => alphabet[randomInt(alphabet.length)];

/** A random password such as "Xk7mQ-p4tRw-9nBhe" that passes the password rules. */
export function createTemporaryPassword() {
  const characters = [pick(UPPER), pick(LOWER), pick(DIGITS)];
  while (characters.length < 15) characters.push(pick(UPPER + LOWER + DIGITS));
  for (let i = characters.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [characters[i], characters[j]] = [characters[j], characters[i]];
  }
  return characters.join('').match(/.{5}/g).join('-');
}

/**
 * Whether an organization user may reset another user's password. A reset lets
 * someone take over the account, so the person must clearly outrank the user.
 * Returns a message, or null when allowed.
 */
export function passwordResetBlock({ actorId, actorIsSuperadmin, actorAuthority, targetId, targetIsSuperadmin, targetAuthority }) {
  if (actorId === targetId) return 'Change your own password in Settings.';
  if (targetIsSuperadmin) return 'A superadmin password can only be reset by Xhaira support.';
  if (!actorIsSuperadmin && !(actorAuthority > targetAuthority)) return 'You can only reset passwords of users with a lower authority level than yours.';
  return null;
}
