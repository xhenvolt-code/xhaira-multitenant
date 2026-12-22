/**
 * POST /api/auth/change-password  { currentPassword, newPassword }
 *
 * A signed-in user changes their own password. Every other device is signed out
 * in the same statement, so an old session can never outlive the old password.
 * Wrong passwords answer 400, not 401: the user is still signed in.
 */
import { NextResponse } from 'next/server.js';
import { cookies } from 'next/headers.js';
import { verifyAuth } from '@/lib/auth-utils.js';
import { isSessionUnavailable } from '@/lib/session.js';
import { comparePassword, hashPassword } from '@/lib/auth.js';
import { changePasswordProblem } from '@/lib/password-rules.js';
import { query, isDatabaseConnectionError } from '@/lib/db.js';
import { extractRequestMetadata, logAuthEvent } from '@/lib/audit.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const MAX_WRONG_ATTEMPTS = 5;
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request) {
  try {
    const auth = await verifyAuth(request);
    if (!auth) return reply({ success: false, error: 'Authentication required' }, 401);

    const body = await request.json().catch(() => null);
    const problem = changePasswordProblem(body || {});
    if (problem) return reply({ success: false, error: problem }, 400);

    const currentSessionId = (await cookies()).get('xhaira_session')?.value;
    const requestMetadata = extractRequestMetadata(request);

    return await runWithOrganizationContext(auth.organizationId, async () => {
      const attempts = await query(
        `SELECT COUNT(*)::int AS wrong FROM audit_logs
          WHERE user_id = $1 AND action = 'PASSWORD_CHANGE_FAILED'
            AND created_at > NOW() - INTERVAL '15 minutes'`,
        [auth.userId]
      );
      if (attempts.rows[0].wrong >= MAX_WRONG_ATTEMPTS) {
        return reply({ success: false, error: 'Too many wrong attempts. Wait 15 minutes and try again.' }, 429);
      }

      const user = (await query('SELECT password_hash FROM users WHERE id = $1 AND organization_id = $2', [auth.userId, auth.organizationId])).rows[0];
      if (!user) return reply({ success: false, error: 'User not found' }, 404);

      if (!(await comparePassword(body.currentPassword, user.password_hash))) {
        await logAuthEvent({ action: 'PASSWORD_CHANGE_FAILED', userId: auth.userId, reason: 'Wrong current password', requestMetadata });
        return reply({ success: false, error: 'Your current password is not correct.' }, 400);
      }

      const passwordHash = await hashPassword(body.newPassword);
      // Matching the old hash stops two changes at once from overwriting each other.
      const changed = await query(
        `WITH changed AS (
           UPDATE users
              SET password_hash = $1, must_reset_password = false, first_login_completed = true, updated_at = NOW()
            WHERE id = $2 AND organization_id = $3 AND password_hash = $4
            RETURNING id
         ), signed_out AS (
           UPDATE sessions SET is_revoked = true
            WHERE user_id IN (SELECT id FROM changed) AND is_revoked = false AND id IS DISTINCT FROM $5::uuid
            RETURNING id
         )
         SELECT (SELECT COUNT(*) FROM changed)::int AS changed, (SELECT COUNT(*) FROM signed_out)::int AS signed_out`,
        [passwordHash, auth.userId, auth.organizationId, user.password_hash, currentSessionId || null]
      );
      if (!changed.rows[0].changed) return reply({ success: false, error: 'Your password was just changed somewhere else. Sign in again.' }, 409);

      await logAuthEvent({ action: 'PASSWORD_CHANGED', userId: auth.userId, requestMetadata });
      const response = reply({ success: true, data: { signedOutDevices: changed.rows[0].signed_out } });
      response.cookies.set('xhaira_must_reset', '', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 0 });
      return response;
    });
  } catch (error) {
    if (isSessionUnavailable(error) || isDatabaseConnectionError(error)) {
      return reply({ success: false, error: 'Service temporarily unavailable. Your password was not changed. Please retry.', code: 'SESSION_UNAVAILABLE' }, 503);
    }
    console.error('[change-password] Error:', error.message);
    return reply({ success: false, error: 'Your password could not be changed. Please try again.' }, 500);
  }
}
