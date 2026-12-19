/**
 * Session Management Utilities
 * Handles server-side session creation, validation, cleanup, and device tracking.
 *
 * Security features:
 *  - Sessions stored server-side only (HTTP-only cookie carries only session ID)
 *  - Device / IP / user-agent recorded per session (multi-device visibility)
 *  - Inactivity timeout enforced (default 60 min; absolute expiry 24 h)
 *  - Sessions can be individually revoked (is_revoked flag)
 *  - No JWT anywhere in this system
 */

import { randomUUID } from 'crypto';
import { query } from './db.js';
import { enterOrganizationContext, runWithOrganizationContext } from './organization-context.js';
import { logEvent, sessionRef } from './xhaira-log.js';

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;   // 7 days absolute max
const INACTIVITY_TIMEOUT_MIN = 60;                        // 60-minute idle timeout
const ACTIVITY_WRITE_INTERVAL_MS = 60 * 1000;            // bump last_activity at most once a minute
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The session could not be checked (database unreachable, timeout, …).
 * Distinct from "no valid session" (getSession returns null): callers answer
 * 503 and the UI offers a retry instead of logging the user out.
 */
export class SessionUnavailableError extends Error {
  constructor(cause) {
    super('Session service temporarily unavailable');
    this.name = 'SessionUnavailableError';
    this.code = 'SESSION_UNAVAILABLE';
    this.status = 503;
    this.response = { success: false, error: 'Service temporarily unavailable. Please retry.', code: 'SESSION_UNAVAILABLE' };
    this.cause = cause;
  }
}

export function isSessionUnavailable(error) {
  return error?.code === 'SESSION_UNAVAILABLE';
}

/**
 * Create a new session for a user.
 *
 * @param {string} userId
 * @param {{ deviceName?: string, ipAddress?: string, userAgent?: string }} [deviceInfo]
 * @returns {Promise<string>} Session ID
 */
export async function createSession(userId, deviceInfo = {}, organizationId) {
  try {
    if (!organizationId) throw new Error('Organization context is required to create a session');
    const sessionId = randomUUID();
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
    const { deviceName, ipAddress, userAgent, browser, os } = deviceInfo;

    await runWithOrganizationContext(organizationId, () => query(
      `INSERT INTO sessions (id, user_id, organization_id, expires_at, created_at, last_activity,
                             device_name, ip_address, user_agent, browser, os,
                             inactivity_timeout_minutes, is_revoked)
       VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $5, $6, $7, $8, $9, $10, false)`,
      [sessionId, userId, organizationId, expiresAt, deviceName ?? null, ipAddress ?? null,
       userAgent ?? null, browser ?? null, os ?? null, INACTIVITY_TIMEOUT_MIN]
    ));

    return sessionId;
  } catch (error) {
    console.error('Error creating session:', error.message);
    throw error;
  }
}

/**
 * Get session data from session ID.
 * Validates: not expired, not revoked, inactivity timeout not exceeded.
 *
 * @param {string} sessionId
 * @returns {Promise<Object|null>}
 */
export async function getSession(sessionId) {
  const ref = sessionRef(sessionId);

  // A malformed cookie is simply not a session (and must not reach the
  // database, where it would raise an error that looks like an outage).
  if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
    logEvent('info', 'auth.session_rejected', { reason: 'malformed', sessionRef: ref });
    return null;
  }

  let row;
  try {
    const result = await query('SELECT public.lookup_session_details($1) AS session', [sessionId]);
    row = result.rows[0]?.session;
  } catch (error) {
    // Could not CHECK the session. This is not the same as "logged out":
    // callers must answer 503 / show a retry, never clear the session.
    logEvent('error', 'auth.session_unavailable', { sessionRef: ref, code: error.code, message: error.message });
    throw new SessionUnavailableError(error);
  }

  if (!row) {
    logEvent('info', 'auth.session_rejected', { reason: 'not_found_expired_or_revoked', sessionRef: ref });
    return null;
  }

  // Platform suspension invalidates institutional access even if a browser
  // still holds an otherwise valid organization session cookie.
  if (row.organizationStatus && row.organizationStatus !== 'active') {
    logEvent('info', 'auth.session_rejected', { reason: 'organization_suspended', sessionRef: ref, organizationId: row.organizationId });
    return null;
  }

  enterOrganizationContext(row.organizationId);

  // Enforce inactivity timeout
  const idleMs = Date.now() - new Date(row.lastActivity).getTime();
  const timeoutMin = row.inactivityTimeoutMinutes ?? INACTIVITY_TIMEOUT_MIN;
  if (idleMs / 60000 > timeoutMin) {
    try {
      await query(`UPDATE sessions SET is_revoked = true WHERE id = $1`, [sessionId]);
    } catch (error) {
      logEvent('warn', 'auth.idle_revoke_failed', { sessionRef: ref, code: error.code });
    }
    logEvent('info', 'auth.session_rejected', {
      reason: 'idle_timeout', sessionRef: ref, userId: row.userId, organizationId: row.organizationId,
      idleMinutes: Math.round(idleMs / 60000), timeoutMinutes: timeoutMin,
    });
    return null;
  }

  // Sliding activity. Previously fire-and-forget: on Vercel the function can
  // freeze before it runs, so last_activity lagged and ACTIVE users were
  // idle-revoked. Now awaited, but only when stale, so it costs at most one
  // write per session per ACTIVITY_WRITE_INTERVAL_MS. Its failure never fails
  // the request (updateSessionActivity logs and swallows).
  if (idleMs > ACTIVITY_WRITE_INTERVAL_MS) {
    await runWithOrganizationContext(row.organizationId, () =>
      updateSessionActivity(sessionId, row.organizationId)
    );
  }

  return {
    id: row.id,
    userId: row.userId,
    organizationId: row.organizationId,
    organization: row.organization,
    expiresAt: row.expiresAt ?? row.expires_at,
    deviceName: row.deviceName,
    ipAddress: row.ipAddress,
    user: {
      id: row.user.id,
      email: row.user.email,
      role: row.user.role,
      status: row.user.status,
    },
  };
}

/**
 * Update session last activity timestamp
 * @param {string} sessionId - Session ID
 * @returns {Promise<void>}
 */
export async function updateSessionActivity(sessionId, organizationId) {
  try {
    await runWithOrganizationContext(organizationId, async () => {
      const sessionResult = await query(
        `UPDATE sessions
         SET last_activity = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING user_id`,
        [sessionId]
      );

      // Also update user's last_seen timestamp
      if (sessionResult.rows[0]?.user_id) {
        await updateUserLastSeen(sessionResult.rows[0].user_id, organizationId);
      }
    });
  } catch (error) {
    console.error('Error updating session activity:', error.message);
  }
}

/**
 * Update user's last_seen timestamp and online status
 * @param {string} userId - User ID
 * @returns {Promise<void>}
 */
export async function updateUserLastSeen(userId, organizationId) {
  try {
    if (!organizationId) throw new Error('Organization context is required to update user presence');
    await runWithOrganizationContext(organizationId, () => query(
      `WITH updated_user AS (
         UPDATE users
         SET last_seen = CURRENT_TIMESTAMP,
             last_seen_at = CURRENT_TIMESTAMP,
             is_online = true
         WHERE id = $1 AND organization_id = $2
         RETURNING id, organization_id
        )
        INSERT INTO user_presence (user_id, organization_id, last_ping, last_seen, status, is_online, updated_at)
        SELECT id, organization_id, NOW(), NOW(), 'online', true, NOW() FROM updated_user
       ON CONFLICT (user_id) DO UPDATE
       SET last_ping = NOW(),
           last_seen = NOW(),
           status = 'online',
           is_online = true,
           organization_id = EXCLUDED.organization_id,
           updated_at = NOW()`,
      [userId, organizationId]
    ));
  } catch (error) {
    if (error.code === '42703') {
      // Column does not exist error - migration not run yet
      return;
    }
    console.error('Error updating user last_seen:', error.message);
  }
}

/**
 * Delete (hard-delete) a session — used on logout
 * @param {string} sessionId
 */
export async function deleteSession(sessionId) {
  try {
    await query(`DELETE FROM sessions WHERE id = $1`, [sessionId]);
  } catch (error) {
    console.error('Error deleting session:', error.message);
    throw error;
  }
}

/**
 * Delete all sessions for a user (logout all devices)
 * @param {string} userId
 */
export async function deleteAllUserSessions(userId) {
  try {
    await query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);
  } catch (error) {
    console.error('Error deleting all user sessions:', error.message);
    throw error;
  }
}

/**
 * Clean up expired sessions from database (maintenance)
 * @returns {Promise<number>} Number of deleted sessions
 */
export async function cleanupExpiredSessions() {
  try {
    const result = await query(
      `DELETE FROM sessions WHERE expires_at <= CURRENT_TIMESTAMP`
    );
    return result.rowCount || 0;
  } catch (error) {
    console.error('Error cleaning up expired sessions:', error.message);
    return 0;
  }
}

/**
 * Get secure cookie options for HTTP-only session cookie
 * @returns {Object} Cookie options for Next.js response
 */
export function getSecureCookieOptions() {
  const isProduction = process.env.NODE_ENV === 'production';
  
  return {
    httpOnly: true,            // Not accessible via JavaScript
    secure: isProduction,      // HTTPS only in production
    // 'lax' sends cookie on same-site navigations AND top-level cross-site navigations
    // (e.g. GET links, redirects). 'strict' would block the cookie during redirect
    // chains on Vercel/Firefox, causing infinite redirect loops.
    sameSite: 'lax',
    maxAge: SESSION_DURATION_MS / 1000, // Convert ms to seconds
    path: '/',
  };
}

/**
 * Get all active sessions for a user (multi-device management)
 *
 * @param {string} userId
 * @returns {Promise<Array>}
 */
export async function getUserSessions(userId) {
  try {
    const result = await query(
      `SELECT id, device_name, browser, os, ip_address, created_at, last_activity, expires_at
       FROM sessions
       WHERE user_id = $1
         AND expires_at > CURRENT_TIMESTAMP
         AND is_revoked = false
       ORDER BY last_activity DESC`,
      [userId]
    );
    return result.rows;
  } catch (error) {
    console.error('Error fetching user sessions:', error.message);
    return [];
  }
}

/**
 * Revoke a specific session (used for "log out this device" feature)
 *
 * @param {string} sessionId
 * @param {string} [requestingUserId] - If set, verifies the session belongs to this user
 * @returns {Promise<boolean>}
 */
export async function revokeSession(sessionId, requestingUserId = null) {
  try {
    let sql = `UPDATE sessions SET is_revoked = true WHERE id = $1`;
    const params = [sessionId];
    if (requestingUserId) {
      sql += ` AND user_id = $2`;
      params.push(requestingUserId);
    }
    const result = await query(sql, params);
    return (result.rowCount ?? 0) > 0;
  } catch (error) {
    console.error('Error revoking session:', error.message);
    return false;
  }
}

/**
 * Revoke all sessions for a user except optionally the current one.
 * Call this on password change or role change.
 *
 * @param {string} userId
 * @param {string} [exceptSessionId] - Don't revoke this session (current session)
 * @returns {Promise<number>} Number of revoked sessions
 */
export async function revokeAllUserSessionsExcept(userId, exceptSessionId = null) {
  try {
    let sql = `UPDATE sessions SET is_revoked = true WHERE user_id = $1 AND is_revoked = false`;
    const params = [userId];
    if (exceptSessionId) {
      sql += ` AND id != $2`;
      params.push(exceptSessionId);
    }
    const result = await query(sql, params);
    return result.rowCount ?? 0;
  } catch (error) {
    console.error('Error revoking all user sessions:', error.message);
    return 0;
  }
}

/**
 * Extract session ID from cookie header
 * @param {Object} cookies - Cookies object from request
 * @returns {string|null} Session ID or null if not found
 */
export function getSessionFromCookies(cookies) {
  if (!cookies) return null;
  return cookies.get('xhaira_session')?.value || null;
}

export default {
  createSession,
  getSession,
  updateSessionActivity,
  deleteSession,
  deleteAllUserSessions,
  cleanupExpiredSessions,
  getSecureCookieOptions,
  getSessionFromCookies,
};
