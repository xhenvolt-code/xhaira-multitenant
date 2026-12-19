/**
 * The public origin (scheme + host) Xhaira is reached at, for links that leave
 * the server: receipt QR codes, MarzPay callback URLs.
 *
 * Order:
 *   1. XHAIRA_PUBLIC_URL, then NEXT_PUBLIC_APP_URL, then API_URL — unless it
 *      points at localhost/127.0.0.1 while running in production (a value
 *      copied from a development .env must never end up in a printed QR code).
 *   2. The host the browser used: X-Forwarded-Host / X-Forwarded-Proto set by
 *      the proxy (Vercel, nginx), then the Host header.
 *   3. The request URL. Behind a reverse proxy this is often
 *      http://localhost:3000, so it is used only when nothing better exists.
 */
const LOOPBACK_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(:\d+)?$/i;
const HOST_PATTERN = /^[a-z0-9.-]+(:\d{1,5})?$/i;

export function isLoopbackOrigin(origin) {
  try {
    return LOOPBACK_HOST.test(new URL(origin).host);
  } catch {
    return false;
  }
}

function configuredOrigin(env) {
  for (const value of [env.XHAIRA_PUBLIC_URL, env.NEXT_PUBLIC_APP_URL, env.API_URL]) {
    if (!value?.trim()) continue;
    try {
      const url = new URL(value.trim());
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
    } catch { /* ignore malformed values */ }
  }
  return null;
}

function headerOrigin(headers) {
  const get = (name) => headers?.get?.(name)?.split(',')[0]?.trim() || '';
  const host = get('x-forwarded-host') || get('host');
  if (!host || !HOST_PATTERN.test(host) || LOOPBACK_HOST.test(host)) return null;
  const forwardedProto = get('x-forwarded-proto').toLowerCase();
  const proto = forwardedProto === 'http' || forwardedProto === 'https' ? forwardedProto : 'https';
  return `${proto}://${host}`;
}

export function getPublicOrigin(request, env = process.env) {
  const production = env.NODE_ENV === 'production';
  const configured = configuredOrigin(env);
  if (configured && !(production && isLoopbackOrigin(configured))) return configured;
  const fromHeaders = headerOrigin(request?.headers);
  if (fromHeaders) return fromHeaders;
  if (configured && !production) return configured;
  try {
    return new URL(request.url).origin;
  } catch {
    return configured;
  }
}
