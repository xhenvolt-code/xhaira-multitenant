/**
 * Auth Utilities - Centralized Authentication Verification
 * Single source of truth for ALL API authentication
 * 
 * CRITICAL: All API routes should use this for consistency
 */

import { cookies } from 'next/headers.js';
import { getSession, isSessionUnavailable, SessionUnavailableError } from './session.js';
import { logEvent, sessionRef, requestIdFrom, clientKindFrom } from './xhaira-log.js';
import { getUserScopeInfo } from './permissions.js';
import { enterOrganizationContext, runWithOrganizationContext } from './organization-context.js';

/**
 * Verify authentication from request
 * Returns auth data or null if not authenticated
 * @param {Request} request - Next.js request object
 * @returns {Promise<{userId: string, email: string, role: string, is_superadmin: boolean} | null>}
 */
export async function verifyAuth(request) {
  const logFields = {
    requestId: requestIdFrom(request),
    path: safePath(request),
    client: clientKindFrom(request),
  };
  try {
    const credential = await getSessionCredential(request);

    if (!credential) {
      // Normal for public pages and logged-out visitors: info, not a warning.
      logEvent('info', 'auth.no_credential', logFields);
      return null;
    }

    const session = await getSession(credential.sessionId);
    if (!session) {
      // getSession already logged the reason (without the session id).
      logEvent('info', 'auth.unauthenticated', { ...logFields, sessionRef: sessionRef(credential.sessionId) });
      return null;
    }

    enterOrganizationContext(session.organizationId);

    const isSuperadmin = session.user.role === 'superadmin';
    // Superadmin is GLOBAL. Everyone else gets the scope from their roles
    // (getUserScopeInfo already degrades to 'OWN'). Should it ever throw, fail
    // closed with 503 rather than keep the GLOBAL default above.
    let dataScope = 'GLOBAL';
    let departmentId = null;
    if (!isSuperadmin) {
      try {
        const scopeInfo = await runWithOrganizationContext(
          session.organizationId,
          () => getUserScopeInfo(session.userId)
        );
        dataScope = scopeInfo.dataScope;
        departmentId = scopeInfo.departmentId;
      } catch (error) {
        logEvent('error', 'auth.scope_unavailable', { ...logFields, userId: session.userId, organizationId: session.organizationId, message: error.message });
        throw new SessionUnavailableError(error);
      }
    }

    return {
      userId: session.userId,
      organizationId: session.organizationId,
      organization: session.organization,
      email: session.user.email,
      role: session.user.role,
      is_superadmin: isSuperadmin,
      status: session.user.status,
      dataScope,
      departmentId,
    };
  } catch (error) {
    // "Couldn't check" must not look like "logged out": rethrow so routes
    // answer 503 (error.status) and clients retry instead of redirecting.
    if (isSessionUnavailable(error)) throw error;
    logEvent('error', 'auth.verify_failed', { ...logFields, message: error.message });
    return null;
  }
}

/**
 * Where the session credential comes from. Today: the HttpOnly web cookie.
 * The Xhaira Android app (Phase 6) will add a Bearer token source here, so
 * every route keeps calling verifyAuth/requireAuth unchanged.
 */
export async function getSessionCredential(_request) {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get('xhaira_session')?.value;
  return sessionId ? { type: 'cookie', sessionId } : null;
}

function safePath(request) {
  try {
    return request?.url ? new URL(request.url).pathname : null;
  } catch {
    return null;
  }
}

/**
 * Require authentication on API routes
 * Use this in API routes that need auth
 * @param {Request} request - Next.js request object
 * @returns {Promise<{userId: string, email: string, role: string, is_superadmin: boolean}>}
 * @throws {Response} 401 if not authenticated
 */
export async function requireAuth(request) {
  const authData = await verifyAuth(request);

  if (!authData) {
    const error = new Error('Unauthorized');
    error.status = 401;
    error.response = {
      success: false,
      error: 'Authentication required',
    };
    throw error;
  }

  return authData;
}

/**
 * Require admin role on API routes
 * @param {Request} request - Next.js request object
 * @returns {Promise<{userId: string, email: string, role: string, is_superadmin: boolean}>}
 * @throws {Response} 401 if not authenticated, 403 if not admin
 */
export async function requireAdmin(request) {
  const authData = await verifyAuth(request);

  if (!authData) {
    const error = new Error('Unauthorized');
    error.status = 401;
    error.response = {
      success: false,
      error: 'Authentication required',
    };
    throw error;
  }

  const isAdmin = authData.is_superadmin || authData.role === 'admin';

  if (!isAdmin) {
    const error = new Error('Forbidden');
    error.status = 403;
    error.response = {
      success: false,
      error: 'Admin privileges required',
    };
    throw error;
  }

  return authData;
}

/**
 * Require superadmin role on API routes
 * @param {Request} request - Next.js request object
 * @returns {Promise<{userId: string, email: string, role: string, is_superadmin: boolean}>}
 * @throws {Response} 401 if not authenticated, 403 if not superadmin
 */
export async function requireSuperAdmin(request) {
  const authData = await verifyAuth(request);

  if (!authData) {
    const error = new Error('Unauthorized');
    error.status = 401;
    error.response = {
      success: false,
      error: 'Authentication required',
    };
    throw error;
  }

  if (!authData.is_superadmin) {
    const error = new Error('Forbidden');
    error.status = 403;
    error.response = {
      success: false,
      error: 'Superadmin privileges required',
    };
    throw error;
  }

  return authData;
}

export default {
  verifyAuth,
  requireAuth,
  requireAdmin,
  requireSuperAdmin,
};
