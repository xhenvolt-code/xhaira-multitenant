/**
 * Get Current User
 * Server-side utility to fetch authenticated user from session
 * Use this in Server Components, layouts, and API routes
 */

import { cookies } from 'next/headers.js';
import { getSession, SessionUnavailableError } from './session.js';
import { findUserById } from './auth.js';
import { enterOrganizationContext } from './organization-context.js';
import { logEvent } from './xhaira-log.js';

/**
 * Get the current authenticated user
 * Call this in Server Components or API routes
 * @returns {Promise<Object|null>} User object or null if not authenticated
 */
export async function getCurrentUser() {
  try {
    return await getCurrentUserOrUnavailable();
  } catch (error) {
    // Kept for existing callers (login/register layouts, a few API routes)
    // that only need "is someone logged in". Protected layouts use
    // getCurrentUserOrUnavailable so an outage is not shown as a logout.
    logEvent('warn', 'auth.current_user_unavailable', { message: error.message });
    return null;
  }
}

/**
 * Like getCurrentUser, but throws SessionUnavailableError when the session
 * could not be CHECKED (database unreachable). Returns null only when there
 * is genuinely no valid session.
 */
export async function getCurrentUserOrUnavailable() {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get('xhaira_session')?.value;
  if (!sessionId) return null;

  const session = await getSession(sessionId); // throws SessionUnavailableError on outage
  if (!session) return null;

  enterOrganizationContext(session.organizationId);

  let user;
  try {
    user = await findUserById(session.userId);
  } catch (error) {
    throw new SessionUnavailableError(error);
  }
  if (!user) {
    logEvent('warn', 'auth.session_user_missing', { userId: session.userId, organizationId: session.organizationId });
    return null;
  }

  // NOTE: users table has no is_superadmin column — derive from role field
  return {
    id: user.id,
    organizationId: session.organizationId,
    organization: session.organization,
    email: user.email,
    role: user.role,
    status: user.status,
    fullName: user.name,
    isSuperadmin: user.role === 'superadmin',
    is_superadmin: user.role === 'superadmin',
    createdAt: user.created_at,
  };
}

/**
 * Get current user or throw error
 * Use this when user MUST be authenticated
 * @returns {Promise<Object>} User object
 * @throws {Error} If user is not authenticated
 */
export async function getCurrentUserOrThrow() {
  const user = await getCurrentUser();
  
  if (!user) {
    throw new Error('Unauthorized: No authenticated user found');
  }
  
  return user;
}

/**
 * Check if current user has a specific role
 * @param {string|string[]} requiredRole - Role(s) to check
 * @returns {Promise<boolean>} True if user has required role
 */
export async function hasRole(requiredRole) {
  const user = await getCurrentUser();
  
  if (!user) {
    return false;
  }

  if (Array.isArray(requiredRole)) {
    return requiredRole.includes(user.role);
  }

  return user.role === requiredRole;
}

/**
 * Check if current user is authenticated
 * @returns {Promise<boolean>} True if user is authenticated
 */
export async function isAuthenticated() {
  const user = await getCurrentUser();
  return !!user;
}

export default {
  getCurrentUser,
  getCurrentUserOrThrow,
  hasRole,
  isAuthenticated,
};
