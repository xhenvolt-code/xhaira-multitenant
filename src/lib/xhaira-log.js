/**
 * Structured server logging for Xhaira (one JSON line per event, readable in
 * Vercel logs and filterable by `event`).
 *
 * Never log credentials: session ids, tokens, cookies, passwords. Fields whose
 * names look like secrets are replaced with "[redacted]". To correlate one
 * session across lines without exposing it, log sessionRef(id) instead.
 */
import { createHash } from 'node:crypto';

const SECRET_KEY = /(session_?id|sessionid|token|cookie|password|secret|authorization)/i;

/** Short, non-reversible reference to a session id, safe to log. */
export function sessionRef(sessionId) {
  if (!sessionId) return null;
  return createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 10);
}

/** Request id from Vercel's header when present, so lines match Vercel's own request view. */
export function requestIdFrom(request) {
  const headers = request?.headers;
  if (!headers?.get) return null;
  return headers.get('x-vercel-id') || headers.get('x-request-id') || null;
}

/** Client kind used in logs: 'app' (Xhaira Android app) or 'web'. */
export function clientKindFrom(request) {
  const headers = request?.headers;
  if (!headers?.get) return null;
  return headers.get('x-xhaira-app-version') ? 'app' : 'web';
}

export function redact(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields || {})) {
    if (value === undefined) continue;
    out[key] = SECRET_KEY.test(key) ? '[redacted]' : value;
  }
  return out;
}

export function logEvent(level, event, fields = {}) {
  const line = JSON.stringify({ level, event, ...redact(fields) });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
}
