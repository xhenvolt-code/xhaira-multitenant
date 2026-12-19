/**
 * The single Xhaira permission decision. Pure: no I/O, so the server
 * (requirePermission / can) and the UI (useCan) use the same rules.
 *
 * Resolution order:
 *   1. no user, suspended user, or a platform key           -> deny
 *   2. explicit per-user deny                                -> deny
 *   3. explicit per-user grant whose scope covers the record -> allow
 *   4. role grant whose scope covers the record              -> allow
 *   5. a role flagged is_superadmin                          -> allow (organization keys only)
 *   6. legacy alias (see catalog.js) held at any scope       -> allow
 *
 * Scopes: own < department < organization.
 *   own          the record's owner is the user
 *   department   the record's department is the user's department
 *   organization any record in the user's organization
 * With no record in the context, any grant of the key passes: the route then
 * narrows its query with scopeFilterFor().
 */
import { LEGACY_ALIASES, SCOPES, isPlatformKey } from './catalog.js';

const RANK = Object.freeze({ own: 1, department: 2, organization: 3 });

export function widestScope(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return RANK[b] > RANK[a] ? b : a;
}

/**
 * Build the effective-permission object from database rows.
 *   roleGrants: [{ key, scope }]
 *   overrides:  [{ key, effect: 'grant'|'deny', scope, expires_at? }]
 */
export function buildEffectivePermissions({ roleGrants = [], overrides = [], isSuperadmin = false, departmentId = null, now = Date.now() } = {}) {
  const grants = new Map();
  const direct = new Map();
  const denies = new Set();
  for (const row of roleGrants) {
    if (!row?.key) continue;
    const scope = SCOPES.includes(row.scope) ? row.scope : 'organization';
    grants.set(row.key, widestScope(grants.get(row.key), scope));
  }
  for (const row of overrides) {
    if (!row?.key) continue;
    if (row.expires_at && new Date(row.expires_at).getTime() <= now) continue;
    if (row.effect === 'deny') denies.add(row.key);
    else if (row.effect === 'grant') {
      const scope = SCOPES.includes(row.scope) ? row.scope : 'organization';
      direct.set(row.key, widestScope(direct.get(row.key), scope));
    }
  }
  return { grants, direct, denies, isSuperadmin: isSuperadmin === true, departmentId };
}

function scopeCovers(scope, user, effective, context) {
  if (!scope) return false;
  const record = context?.record;
  if (!record) return true;
  if (scope === 'organization') return true;
  if (scope === 'department') {
    const department = effective.departmentId ?? user?.departmentId ?? null;
    return department != null && record.departmentId != null && String(record.departmentId) === String(department);
  }
  return user?.id != null && record.ownerUserId != null && String(record.ownerUserId) === String(user.id);
}

/** Returns { allowed, scope, source } so callers can explain and audit decisions. */
export function decide(user, effective, key, context = {}) {
  if (!user || !effective || typeof key !== 'string' || !key) return { allowed: false, scope: null, source: 'none' };
  if (user.status === 'suspended' || user.status === 'pending') return { allowed: false, scope: null, source: 'inactive' };
  if (isPlatformKey(key)) return { allowed: false, scope: null, source: 'platform' };
  if (effective.denies.has(key)) return { allowed: false, scope: null, source: 'denied' };

  const directScope = effective.direct.get(key);
  if (directScope && scopeCovers(directScope, user, effective, context)) {
    return { allowed: true, scope: directScope, source: 'direct' };
  }
  const roleScope = effective.grants.get(key);
  if (roleScope && scopeCovers(roleScope, user, effective, context)) {
    return { allowed: true, scope: roleScope, source: 'role' };
  }
  if (effective.isSuperadmin) return { allowed: true, scope: 'organization', source: 'superadmin' };

  for (const legacy of LEGACY_ALIASES[key] || []) {
    if (effective.denies.has(legacy)) continue;
    const legacyScope = widestScope(effective.direct.get(legacy), effective.grants.get(legacy));
    if (legacyScope && scopeCovers(legacyScope, user, effective, context)) {
      return { allowed: true, scope: legacyScope, source: 'legacy' };
    }
  }
  return { allowed: false, scope: null, source: 'none' };
}

export function can(user, effective, key, context) {
  return decide(user, effective, key, context).allowed;
}

/** Widest scope at which the user holds the key (for narrowing list queries). */
export function scopeFor(user, effective, key) {
  const result = decide(user, effective, key);
  return result.allowed ? result.scope : null;
}

/** Serializable form for /api/auth/me and the UI: { key: scope } plus denies. */
export function serializeEffective(effective) {
  const scopes = {};
  for (const [key, scope] of effective.grants) scopes[key] = scope;
  for (const [key, scope] of effective.direct) scopes[key] = widestScope(scopes[key], scope);
  for (const key of effective.denies) delete scopes[key];
  return { scopes, denies: [...effective.denies], isSuperadmin: effective.isSuperadmin, departmentId: effective.departmentId ?? null };
}

export function deserializeEffective(data) {
  return {
    grants: new Map(Object.entries(data?.scopes || {})),
    direct: new Map(),
    denies: new Set(data?.denies || []),
    isSuperadmin: data?.isSuperadmin === true,
    departmentId: data?.departmentId ?? null,
  };
}
