import { hashPassword } from '@/lib/auth.js';
import { query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';
import { createTemporaryPassword } from '@/lib/temporary-password.js';

/**
 * Give a user a temporary password. In one statement: replaces the password,
 * requires a new one at next sign-in, signs out every device and writes the
 * organization's audit log. The caller must have checked who may do this.
 *
 * @returns the temporary password (never stored or logged), or null if the user is gone
 */
export async function resetUserPassword({ organizationId, userId, actorUserId = null, onlySuperadmin = false, details = {} }) {
  const temporaryPassword = createTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const result = await runWithOrganizationContext(organizationId, () => query(
    `WITH changed AS (
       UPDATE users
          SET password_hash = $1, must_reset_password = true, updated_at = NOW()
        WHERE id = $2 AND organization_id = $3 AND (role = 'superadmin') = $4::boolean
        RETURNING id, email
     ), signed_out AS (
       UPDATE sessions SET is_revoked = true
        WHERE user_id IN (SELECT id FROM changed) AND is_revoked = false
        RETURNING id
     ), logged AS (
       INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, organization_id)
       SELECT $5::uuid, 'PASSWORD_RESET_BY_ADMIN', 'user', id, jsonb_build_object('email', email) || $6::jsonb, $3
         FROM changed
     )
     SELECT id FROM changed`,
    [passwordHash, userId, organizationId, onlySuperadmin, actorUserId, JSON.stringify(details)]
  ));
  return result.rows[0] ? temporaryPassword : null;
}
