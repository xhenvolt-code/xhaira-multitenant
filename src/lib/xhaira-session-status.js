/**
 * Pure client-side session-state rules for Xhaira, shared by the web app and
 * (later) the Capacitor app. Kept free of React/Next imports so it is unit
 * testable with `node --test`.
 */

/** Fired on window when any data request gets HTTP 401. */
export const XHAIRA_UNAUTHENTICATED_EVENT = 'xhaira:unauthenticated';

/**
 * Map the result of GET /api/auth/me to a session status.
 * Only a real 401 means "logged out". Network errors, timeouts and 5xx
 * (including 503 SESSION_UNAVAILABLE) mean "couldn't check": retry.
 */
export function nextSessionStatus({ httpStatus, networkError } = {}) {
  if (networkError) return 'error';
  if (httpStatus >= 200 && httpStatus < 300) return 'ready';
  if (httpStatus === 401) return 'unauthenticated';
  return 'error';
}

/** Exponential backoff with a cap: 1s, 2s, 4s, … 30s. */
export function retryDelayMs(failureCount) {
  const n = Math.max(1, failureCount);
  return Math.min(30_000, 1_000 * 2 ** (n - 1));
}

/** HTTP statuses worth one automatic retry for idempotent requests. */
export function isTransientStatus(status) {
  return status === 502 || status === 503 || status === 504;
}
