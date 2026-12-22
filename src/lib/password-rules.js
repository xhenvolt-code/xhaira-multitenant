/** Rules for a user's password, shared by first-login setup and Change Password. */
export function passwordProblem(password) {
  if (typeof password !== 'string' || !password) return 'Enter a new password.';
  if (password.length < 8) return 'Password must be at least 8 characters long.';
  // bcrypt ignores everything after 72 bytes.
  if (new TextEncoder().encode(password).length > 72) return 'Password is too long. Use 72 characters or fewer.';
  if (!/[A-Z]/.test(password)) return 'Password must contain at least one uppercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must contain at least one number.';
  return null;
}

/** Checks the Change Password form. Returns a message, or null when it is fine. */
export function changePasswordProblem({ currentPassword, newPassword } = {}) {
  if (typeof currentPassword !== 'string' || !currentPassword) return 'Enter your current password.';
  const problem = passwordProblem(newPassword);
  if (problem) return problem;
  return currentPassword === newPassword ? 'The new password must be different from the current one.' : null;
}
