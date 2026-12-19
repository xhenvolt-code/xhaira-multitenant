import { redirect } from 'next/navigation';
import { getCurrentUserOrUnavailable } from '@/lib/current-user.js';
import { isSessionUnavailable } from '@/lib/session.js';
import { logEvent } from '@/lib/xhaira-log.js';
import { XhairaSessionUnavailable } from '@/components/auth/XhairaSessionUnavailable';
import { RoutePermissionGuard } from '@/components/layout/RoutePermissionGuard';

// This route group is authenticated, so its manifest can safely resolve the
// current organization's name and icon before the page hydrates.
export const metadata = {
  manifest: '/api/organization/manifest',
};

/**
 * Protected App Layout
 * Server-side auth check before rendering any /app/* routes.
 * Wraps children in RoutePermissionGuard for client-side permission enforcement.
 */
export default async function AppLayout({ children }) {
  // Check authentication on server before rendering. An outage while checking
  // is NOT a logout: show a retrying screen and keep the session.
  let user;
  try {
    user = await getCurrentUserOrUnavailable();
  } catch (error) {
    if (isSessionUnavailable(error)) return <XhairaSessionUnavailable />;
    throw error;
  }

  // If no valid session, redirect to login (getSession logged the reason)
  if (!user) {
    logEvent('info', 'app_layout.redirect_login', {});
    redirect('/login');
  }

  // User is authenticated — apply route-level permission guard
  return <RoutePermissionGuard>{children}</RoutePermissionGuard>;
}
