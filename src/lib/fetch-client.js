/**
 * Client-side fetch utility for Xhaira pages.
 * Includes credentials, parses JSON, and returns the parsed body with
 * response metadata (`ok`, `status`, `_ok`, `_status`, `.json()`) for
 * backward compatibility with existing callers.
 *
 * Reliability rules (ROOT_CAUSE_REPORT.md RC-4/RC-6):
 *  - Every request has a timeout (default 20 s) so a stalled mobile
 *    connection fails visibly instead of spinning forever.
 *  - GET requests get ONE automatic retry after a network error or a
 *    502/503/504. Non-GET requests are never retried (not idempotent).
 *  - HTTP 401 fires the `xhaira:unauthenticated` window event; the
 *    PermissionProvider re-checks the session once and sends the user to
 *    /login only if the session is really gone.
 *  - Network failures (after the retry) throw an Error with a readable
 *    message and `networkError: true`, as before, so callers' catch blocks
 *    show their error state.
 */
import { XHAIRA_UNAUTHENTICATED_EVENT, isTransientStatus } from './xhaira-session-status.js';

const DEFAULT_TIMEOUT_MS = 20_000;
const RETRY_DELAY_MS = 1_000;

function withMeta(data, res) {
  data.json = () => Promise.resolve(data);
  data.ok = res.ok;
  data.status = res.status;
  data._status = res.status;
  data._ok = res.ok;
  return data;
}

async function attempt(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // Respect a caller-supplied signal as well as our timeout.
  const callerSignal = options.signal;
  const onCallerAbort = () => controller.abort();
  callerSignal?.addEventListener?.('abort', onCallerAbort);
  try {
    return await fetch(url, { ...options, credentials: 'include', signal: controller.signal });
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener?.('abort', onCallerAbort);
  }
}

/**
 * @param {string} url
 * @param {RequestInit & { timeoutMs?: number }} options
 */
export async function fetchWithAuth(url, options = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...fetchOptions } = options;
  const method = (fetchOptions.method || 'GET').toUpperCase();
  const retryable = method === 'GET' || method === 'HEAD';

  let res;
  try {
    res = await attempt(url, fetchOptions, timeoutMs);
    if (retryable && isTransientStatus(res.status)) {
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      res = await attempt(url, fetchOptions, timeoutMs);
    }
  } catch (error) {
    if (fetchOptions.signal?.aborted) throw error; // caller cancelled: keep old behaviour
    if (retryable) {
      try {
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        res = await attempt(url, fetchOptions, timeoutMs);
      } catch {
        res = null;
      }
    }
    if (!res) {
      // Throw (as before) so every existing caller's catch shows its error
      // state; returning a value here would let pages that don't check
      // `ok` render an empty list, the very symptom being fixed.
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const networkError = new Error(offline
        ? 'You appear to be offline. Check your connection and try again.'
        : 'Could not reach Xhaira. Check your connection and try again.');
      networkError.networkError = true;
      throw networkError;
    }
  }

  if (res.status === 401 && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(XHAIRA_UNAUTHENTICATED_EVENT, { detail: { url } }));
  }

  try {
    const data = await res.json();
    if (typeof data === 'object' && data !== null) return withMeta(data, res);
    return data;
  } catch {
    return withMeta({ success: false, error: `HTTP ${res.status}: ${res.statusText}` }, res);
  }
}

export default fetchWithAuth;
