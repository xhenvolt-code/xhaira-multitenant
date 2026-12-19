'use client';

/**
 * Permission Provider & Hook
 * Client-side permission context loaded from /api/auth/me
 * Provides: usePermissions() hook for checking permissions anywhere in the UI
 */

import { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { decide, deserializeEffective } from '@/lib/authz/can';
import { useRouter } from 'next/navigation';
import { nextSessionStatus, retryDelayMs, XHAIRA_UNAUTHENTICATED_EVENT } from '@/lib/xhaira-session-status';

const PermissionContext = createContext({
  user: null,
  permissions: [],
  hierarchyLevel: 5,
  pendingApprovals: 0,
  loading: true,
  status: 'loading',
  hasPermission: () => false,
  can: () => false,
  hasAnyPermission: () => false,
  hasModuleAccess: () => false,
  refreshPermissions: () => {},
});

const ME_TIMEOUT_MS = 10_000;
const REVALIDATE_AFTER_MS = 30_000;

/**
 * status:
 *   'loading'         first load in progress
 *   'ready'           user + permissions loaded
 *   'unauthenticated' server said 401 (no valid session)
 *   'error'           couldn't load (network, timeout, 5xx); retrying.
 *                     The last known user is kept, so the UI does not
 *                     collapse to "no permissions" on a flaky network.
 * `loading` stays true while there is no known user and we are still trying,
 * so guards wait instead of treating "not loaded yet" as "denied".
 */
export function PermissionProvider({ children }) {
  const [state, setState] = useState({
    user: null,
    permissions: [],
    hierarchyLevel: 5,
    pendingApprovals: 0,
    status: 'loading',
  });
  const failures = useRef(0);
  const retryTimer = useRef(null);
  const lastLoadedAt = useRef(0);
  const inFlight = useRef(null);

  const loadPermissions = useCallback(() => {
    if (inFlight.current) return inFlight.current;
    clearTimeout(retryTimer.current);

    const run = (async () => {
      let outcome;
      let data = null;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), ME_TIMEOUT_MS);
      try {
        // Organization branding (including its logo) can change in Settings, so
        // don't allow a cached user response to keep serving stale branding.
        const res = await fetch('/api/auth/me', {
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        });
        outcome = { httpStatus: res.status };
        if (res.ok) data = await res.json();
      } catch {
        outcome = { networkError: true };
      } finally {
        clearTimeout(timeout);
      }

      const status = nextSessionStatus(outcome);
      if (status === 'ready' && data?.user) {
        failures.current = 0;
        lastLoadedAt.current = Date.now();
        const user = data.user;
        setState({
          user,
          permissions: user.permissions || [],
          hierarchyLevel: user.hierarchy_level ?? 5,
          pendingApprovals: user.pending_approvals ?? 0,
          status: 'ready',
        });
      } else if (status === 'unauthenticated') {
        failures.current = 0;
        setState({ user: null, permissions: [], hierarchyLevel: 5, pendingApprovals: 0, status });
        // Session is gone (expired, idle-revoked, logged out elsewhere). Inside
        // the app, go to login instead of showing empty pages full of 401s.
        if (window.location.pathname.startsWith('/app/') && !window.location.pathname.startsWith('/app/platform')) {
          const next = encodeURIComponent(window.location.pathname + window.location.search);
          window.location.replace(`/login?next=${next}`);
        }
      } else {
        // Temporary problem: keep what we had and retry with backoff.
        failures.current += 1;
        setState((prev) => ({ ...prev, status: 'error' }));
        retryTimer.current = setTimeout(() => { loadPermissions(); }, retryDelayMs(failures.current));
      }
    })();

    inFlight.current = run;
    run.finally(() => { inFlight.current = null; });
    return run;
  }, []);

  useEffect(() => {
    loadPermissions();

    // Mobile tabs/apps are paused in the background; timers don't run and the
    // session may have expired. Re-check when the user comes back or reconnects.
    const revalidate = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastLoadedAt.current < REVALIDATE_AFTER_MS) return;
      loadPermissions();
    };
    const onOnline = () => loadPermissions();
    // A data request got 401: confirm with /api/auth/me once (single flight).
    const onUnauthenticated = () => loadPermissions();

    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('focus', revalidate);
    window.addEventListener('online', onOnline);
    window.addEventListener(XHAIRA_UNAUTHENTICATED_EVENT, onUnauthenticated);
    return () => {
      clearTimeout(retryTimer.current);
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('focus', revalidate);
      window.removeEventListener('online', onOnline);
      window.removeEventListener(XHAIRA_UNAUTHENTICATED_EVENT, onUnauthenticated);
    };
  }, [loadPermissions]);

  /**
   * Check if user has a specific permission (e.g., 'deals.create')
   */
  // Same decision rules as the server (src/lib/authz/can.js): explicit deny,
  // direct grant, role grant with scope, superadmin role, legacy aliases.
  const effective = useMemo(() => {
    const access = state.user?.permission_access;
    if (access) return deserializeEffective(access);
    // Older /api/auth/me responses: a flat key list, all at organization scope.
    return deserializeEffective({
      scopes: Object.fromEntries((state.permissions || []).map((key) => [key, 'organization'])),
    });
  }, [state.user, state.permissions]);

  /**
   * can('members.photo.capture') or can(key, { record: { ownerUserId, departmentId } })
   */
  const hasPermission = useCallback(
    (permission, context) => {
      if (!state.user) return false;
      if (state.user.is_superadmin) return !String(permission).startsWith('platform.');
      if (state.permissions.includes('*')) return true;
      return decide({ id: state.user.id, status: state.user.status }, effective, permission, context).allowed;
    },
    [state.user, state.permissions, effective]
  );

  /**
   * Check if user has ANY of the given permissions
   */
  const hasAnyPermission = useCallback(
    (permissionList) => {
      if (!state.user) return false;
      if (state.user.is_superadmin) return true;
      if (state.permissions.includes('*')) return true;
      return permissionList.some(p => hasPermission(p));
    },
    [state.user, state.permissions, hasPermission]
  );

  /**
   * Check if user has access to a module (any action on that module)
   */
  const hasModuleAccess = useCallback(
    (module) => {
      if (!state.user) return false;
      if (state.user.is_superadmin) return true;
      if (state.permissions.includes('*')) return true;
      return state.permissions.some(p => p.startsWith(`${module}.`));
    },
    [state.user, state.permissions]
  );

  const value = {
    ...state,
    loading: state.status === 'loading' || (state.status === 'error' && !state.user),
    hasPermission,
    can: hasPermission,
    hasAnyPermission,
    hasModuleAccess,
    refreshPermissions: loadPermissions,
  };

  return (
    <PermissionContext.Provider value={value}>
      {children}
    </PermissionContext.Provider>
  );
}

/**
 * Hook: use permissions context in any component
 */
export function usePermissions() {
  return useContext(PermissionContext);
}

/**
 * Hook: one permission decision, e.g. useCan('members.photo.capture').
 * Returns false while permissions are still loading.
 */
export function useCan(permission, context) {
  const { can, loading } = useContext(PermissionContext);
  return !loading && can(permission, context);
}

/**
 * Component: conditionally render children based on permission
 */
export function PermissionGate({ permission, module, any, fallback = null, children }) {
  const { hasPermission: checkPerm, hasModuleAccess, hasAnyPermission } = usePermissions();

  if (permission && !checkPerm(permission)) return fallback;
  if (module && !hasModuleAccess(module)) return fallback;
  if (any && !hasAnyPermission(any)) return fallback;

  return children;
}

/**
 * Component: page-level guard that redirects to /app/unauthorized
 * when the current user lacks the required permission or module access.
 *
 * Usage:
 *   <PermissionGuard permission="finance.view">
 *     <FinancePage />
 *   </PermissionGuard>
 *
 *   <PermissionGuard module="reports">  — any action on 'reports' module
 *   <PermissionGuard any={['deals.view','clients.view']}>
 */
export function PermissionGuard({ permission, module, any, children }) {
  const { loading, hasPermission: checkPerm, hasModuleAccess, hasAnyPermission } = usePermissions();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;

    const allowed =
      (permission && checkPerm(permission)) ||
      (module && hasModuleAccess(module)) ||
      (any && hasAnyPermission(any));

    if (!allowed) {
      router.replace('/app/unauthorized');
    }
  }, [loading, permission, module, any, checkPerm, hasModuleAccess, hasAnyPermission, router]);

  // While permissions load, render nothing (prevents flash)
  if (loading) return null;

  const allowed =
    (permission && checkPerm(permission)) ||
    (module && hasModuleAccess(module)) ||
    (any && hasAnyPermission(any));

  if (!allowed) return null;

  return children;
}
