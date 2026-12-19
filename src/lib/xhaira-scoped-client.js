/**
 * Pooler-safe database scoping for Xhaira.
 *
 * Production connects through Neon's pooled endpoint (PgBouncer, transaction
 * mode). There, consecutive statements on one `pg` client can run on
 * DIFFERENT server connections unless they are inside one transaction. The old
 * db.js ran `SET ROLE xhaira_runtime` and a session-level
 * `set_config('app.organization_id', …, false)` as separate statements, so the
 * real query could run with no organization (RLS returns zero rows) or with
 * another tenant's leftover organization (see ROOT_CAUSE_REPORT.md, RC-1).
 *
 * Fix: every statement runs inside a transaction that first sets the role and
 * organization with transaction-local settings (`is_local = true`), the same
 * pattern src/lib/payments/settlement-account.js already used. Nothing is left
 * on the server connection afterwards.
 *
 * Behaviour callers see is unchanged:
 *  - A plain `client.query(sql)` still behaves like autocommit: it commits on
 *    success, rolls back on error, and the client stays usable after an error.
 *  - `BEGIN … COMMIT/ROLLBACK` issued by the caller still forms one transaction
 *    (with the caller's own BEGIN options, e.g. isolation level).
 */

const ORIGINAL_QUERY = Symbol.for('xhaira.originalQuery');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ROLE_PATTERN = /^[a-z_][a-z0-9_]*$/;
const BEGIN_PATTERN = /^\s*(BEGIN|START\s+TRANSACTION)\b/i;
const END_PATTERN = /^\s*(COMMIT|END|ROLLBACK)\s*(TRANSACTION|WORK)?\s*;?\s*$/i;

function statementText(args) {
  const [first] = args;
  if (typeof first === 'string') return first;
  if (first && typeof first.text === 'string') return first.text;
  return '';
}

/** SQL that applies role + organization for the current transaction only. */
export function scopeStatement(role, organizationId) {
  if (!ROLE_PATTERN.test(role)) throw new TypeError(`Invalid database role: ${role}`);
  const org = organizationId || '';
  if (org && !UUID_PATTERN.test(org)) {
    throw new TypeError('A valid organization ID is required for database access');
  }
  // Both values are validated against strict patterns above, so inlining is safe
  // and lets BEGIN + scope travel in a single round trip.
  return `SELECT set_config('role', '${role}', true), set_config('app.organization_id', '${org}', true)`;
}

/**
 * Wrap a checked-out pg client so all its statements run role- and
 * organization-scoped. `releaseRaw` is the client's original release function.
 */
export function scopeClient(client, { role, organizationId, releaseRaw }) {
  // pg's Pool hands out the SAME client object again on a later checkout.
  // Always wrap the driver's original query (never a previous request's
  // wrapper, which would carry that request's organization) and restore it
  // on release.
  const originalQuery = client[ORIGINAL_QUERY] || client.query;
  client[ORIGINAL_QUERY] = originalQuery;
  const rawQuery = originalQuery.bind(client);
  const scope = scopeStatement(role, organizationId);
  let inCallerTransaction = false;
  let releasePromise;

  async function query(...args) {
    const text = statementText(args);

    if (BEGIN_PATTERN.test(text)) {
      if (inCallerTransaction) return rawQuery(...args); // Postgres warns; same as before
      const result = await rawQuery(...args);
      inCallerTransaction = true;
      try {
        await rawQuery(scope);
      } catch (error) {
        inCallerTransaction = false;
        await rawQuery('ROLLBACK').catch(() => {});
        throw error;
      }
      return result;
    }

    if (END_PATTERN.test(text)) {
      inCallerTransaction = false;
      return rawQuery(...args);
    }

    if (inCallerTransaction) return rawQuery(...args);

    // Autocommit statement: its own scoped transaction.
    await rawQuery(`BEGIN; ${scope}`);
    let result;
    try {
      result = await rawQuery(...args);
    } catch (error) {
      await rawQuery('ROLLBACK').catch(() => {});
      throw error;
    }
    await rawQuery('COMMIT');
    return result;
  }

  client.query = query;
  client.release = (error) => {
    if (!releasePromise) {
      releasePromise = (async () => {
        let releaseError = error;
        if (inCallerTransaction) {
          // Caller left a transaction open: never commit work implicitly.
          inCallerTransaction = false;
          try {
            await rawQuery('ROLLBACK');
          } catch (rollbackError) {
            releaseError = rollbackError;
          }
        }
        client.query = originalQuery;
        return releaseRaw(releaseError);
      })();
    }
    return releasePromise;
  };
  return client;
}
