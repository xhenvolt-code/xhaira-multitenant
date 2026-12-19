/**
 * Additive permission/role changes.
 *
 * The old screens sent the whole list ("this role now has exactly these 50
 * permissions") and the server replaced everything with it. A stale list, a
 * failed load, or two people editing at once silently removed grants.
 *
 * Now a change is a diff: { grant: [...ids], revoke: [...ids] }. The server
 * applies it to whatever is stored at that moment, so:
 *   50 stored + grant 1   -> 51
 *   50 stored + revoke 1  -> 49
 *   two editors adding different grants -> both kept.
 * Pure functions here; the database code lives in src/lib/rbac-tenant.js.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function idList(value, field) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string' || !UUID.test(id))) {
    throw new TypeError(`${field} must be an array of UUIDs`);
  }
  return [...new Set(value.map((id) => id.toLowerCase()))];
}

/**
 * Read { grant, revoke } (or { add, remove }) from a request body.
 * Returns null when the body carries no diff fields at all.
 */
export function parseGrantDiff(body, { grantField = 'grant', revokeField = 'revoke' } = {}) {
  const hasGrant = body?.[grantField] !== undefined || body?.add !== undefined;
  const hasRevoke = body?.[revokeField] !== undefined || body?.remove !== undefined;
  if (!hasGrant && !hasRevoke) return null;
  const grant = idList(body[grantField] ?? body.add, grantField);
  const revoke = idList(body[revokeField] ?? body.remove, revokeField);
  const both = grant.filter((id) => revoke.includes(id));
  if (both.length > 0) throw new TypeError('The same id cannot be granted and revoked in one change');
  return { grant, revoke };
}

/** The diff that turns `before` into `after` (both arrays of ids). */
export function diffIds(before, after) {
  const from = new Set((before || []).map((id) => String(id).toLowerCase()));
  const to = new Set((after || []).map((id) => String(id).toLowerCase()));
  return {
    grant: [...to].filter((id) => !from.has(id)),
    revoke: [...from].filter((id) => !to.has(id)),
  };
}

/** Apply a diff to the stored ids. Only listed ids change. */
export function applyDiff(current, { grant = [], revoke = [] }) {
  const result = new Set((current || []).map((id) => String(id).toLowerCase()));
  for (const id of revoke) result.delete(String(id).toLowerCase());
  for (const id of grant) result.add(String(id).toLowerCase());
  return [...result];
}

/** What a diff will actually change against the stored ids (no-ops removed). */
export function effectiveDiff(current, diff) {
  const stored = new Set((current || []).map((id) => String(id).toLowerCase()));
  return {
    grant: diff.grant.filter((id) => !stored.has(id)),
    revoke: diff.revoke.filter((id) => stored.has(id)),
  };
}

export function isEmptyDiff(diff) {
  return !diff || (diff.grant.length === 0 && diff.revoke.length === 0);
}
