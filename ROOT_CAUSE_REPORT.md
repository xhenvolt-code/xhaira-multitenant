# Root-Cause Report — intermittent data, hidden permissions, "session" errors, mobile

_Phases 2–4. Based on commit `373c535` and the Vercel log sample from 2026-12-19 13:41–13:57. No code changed yet._

## Summary

1. **There are no refresh tokens in this system.** It uses opaque DB sessions (`lib/session.js:1-11`). The usual "refresh-token rotation race" cannot happen here. Similar symptoms come from the causes below.
2. **Most `[Auth] No session cookie found` lines are not users losing their cookie.** They all come from `/api/organization/manifest`. Browsers fetch `<link rel="manifest">` **without cookies** unless `crossorigin="use-credentials"` is set, so that route returns 401 on every `/app` page load.
3. The two real intermittent bugs:
   - Tenant context is set with **session-level `SET` statements over Neon's transaction-mode pooler** (RC-1). Postgres RLS then silently filters everything out.
   - Empty or failed permission loads are **cached on the server for 5 minutes and on the client until a hard reload** (RC-3, RC-4).
4. A **deterministic production outage** sits alongside them: migration `1001_member_private_photos.sql` (from the last feature commit `4a8fa58`) and the report views were never applied to the production database (RC-2). Every members, loans or accounts endpoint returns 500.

## Root-cause table

| # | Symptom | Log evidence | Root cause | File:line | Severity | Proposed fix |
|---|---|---|---|---|---|---|
| RC-1 | Lists sometimes empty, fine after refresh; permissions sometimes missing; possible **cross-tenant reads** | `[Database] Initializing PostgreSQL pool for host ep-…-pooler…neon.tech` (pooler host confirmed). No error lines, as expected, because RLS returns 0 rows instead of failing | `SET ROLE` and `set_config('app.organization_id', $1, false)` run as **separate, non-transactional statements** on a PgBouncer **transaction-mode** pooler. Each statement can land on a different server connection. The real query can then run with an empty org (RLS returns `[]`), with **another tenant's org id** left over from a previous client, or with the owner role. `RESET` also runs on arbitrary backends. The platform pool has the same flaw. | `src/lib/db.js:141-170` (tenant), `:207-232` (platform); RLS returns NULL ctx → 0 rows: `migrations/956…:12-18,75` | **Critical** (data correctness and tenant isolation) | Run every tenant query in an explicit transaction using `SET LOCAL ROLE` + `set_config(…, true)` (transaction-scoped, pooler-safe). Add a reproduction test that runs parallel requests for two orgs and asserts no empty or cross-org rows. **Confidence: high.** Neon documents that its pooler uses transaction mode with no session `SET` support. I'll confirm with a read-only test script before changing code. |
| RC-2 | Members, loans, account summary, member search, reports fail completely | `column m.photo_public_id does not exist` (`/api/members/search`, `/api/loans`, `/api/members/accounts/summary`, `/api/members/:id/accounts`); `relation "v_monthly_financials"` / `"v_prospect_pipeline" does not exist` (`/api/reports`) | **Schema drift.** Code was deployed before its migrations. `migrations/1001_member_private_photos.sql` adds `photo_public_id`, and 13 route files select it. Nothing in the build or deploy runs migrations. | `migrations/1001_member_private_photos.sql:3-7`; e.g. `src/app/api/members/route.js`, `src/app/api/loans/route.js`; report views missing in prod | **Critical** (current outage, not intermittent) | **Immediate:** apply migration 1001 and the report-view migration to production (your call; I won't touch prod without approval). **Then:** a single migration runner with a `schema_migrations` table and a deploy/CI check that fails when migrations are pending. |
| RC-3 | Permissions hidden or "access denied" until refresh, for up to 5 min | `/app/unauthorized` page hits in the logs | `getCachedPermissions` caches the result **even when it is empty** (e.g. after an RC-1 bad context) for 5 min per serverless instance. Helper loaders catch errors and return defaults. | `src/lib/permissions.js:28,36-54`; catch-and-default at `:285`, `:325` | **High** | Don't cache empty or errored results. Throw on load failure so `/api/auth/me` returns 5xx, not a valid-looking empty list. Shorter TTL plus explicit invalidation on role change. |
| RC-4 | UI elements missing until a manual refresh; worse on flaky mobile networks | none (client side) | `PermissionProvider` (root layout) calls `/api/auth/me` **once** on mount. Any 401, 5xx or network error becomes `user=null, permissions=[], loading=false` with no retry, no error state and no revalidation on focus, visibility or reconnect. `RoutePermissionGuard` then treats "failed to load" as "denied". | `src/components/providers/PermissionProvider.js:33-58`; `RoutePermissionGuard.js:211-240` | **High** | Explicit `status: loading/ready/error/unauthenticated`. Retry with backoff on network/5xx, redirect to login only on 401, and never redirect to `/unauthorized` in the error state. Revalidate on `visibilitychange`, `focus` and `online`. |
| RC-5 | Logged out after coming back to the app ("revoked" sessions); much worse on mobile | `[AppLayout] No valid session found — redirecting to /login` (`/app/dashboard`, `/app/unauthorized`, `/app/finance/*`) while the cookie is present | (a) 60-min **idle timeout revokes inside a read** (`getSession`). On mobile the heartbeat stops when the tab is hidden, so any longer background = forced logout, and all parallel requests on resume get 401. (b) The `last_activity` bump is **fire-and-forget** (`.catch(()=>{})`, not awaited, no `after()`/`waitUntil`). On Vercel the function can freeze before it runs, and under RC-1 the UPDATE can hit 0 rows. So `last_activity` lags real activity and **active** users get idle-revoked. | `src/lib/session.js:76-88`; heartbeat `src/lib/use-heartbeat.js:50-56` | **High** | Await the bump or use Next's `after()`, and only write when more than ~60 s stale (fewer writes). Decide the product policy: keep 60 min idle on web but tie it to real activity; for the APK use the Phase 6 token model. Never let a read path revoke without logging why. |
| RC-6 | Transient DB problems look like "logged out" | `[AppLayout] No valid session found` shortly after `[Database] Initializing PostgreSQL pool` (cold start 13:56:57 → redirects 13:56:58) | `getSession`, `verifyAuth` and `getCurrentUser` **catch every error and return null**, so a connection timeout or pool error becomes a 401 or a redirect to `/login`. | `src/lib/session.js:105-108`; `src/lib/auth-utils.js:63-66`; `src/lib/current-user.js:57-60` | **High** | Distinguish "no/invalid session" (null) from "couldn't check" (throw). API returns 503 and the layout shows a retryable error, not a logout. |
| RC-7 | Log flood of `[Auth] No session cookie found`; PWA install/name/icon broken on `/app` pages | ~35 of the sampled lines, all on `/api/organization/manifest` | Manifest is requested via `<link rel="manifest">` (credentials omitted by spec) but the route requires the session cookie, so it always returns 401. | `src/app/app/(tenant)/layout.js:7-9`; `src/app/api/organization/manifest/route.js:8` | **Medium** (noise hides real errors; breaks install) | Use a static manifest, or emit `crossOrigin: 'use-credentials'` on the manifest link, or serve the tenant identity without auth (it is non-sensitive). Then stop logging normal unauthenticated hits as warnings. |
| RC-8 | Home-screen icon missing on iOS; random `/login` redirects for assets | `[Middleware] no cookie → /login (path=/apple-touch-icon.png)` | `PROTECTED_PREFIXES` check is `pathname.startsWith('/app')`, which matches `/apple-touch-icon.png`. Matcher also runs middleware on every public file. | `middleware.ts:27,69`; matcher `:92` | **Medium** (mobile) | Match `/app` or `/app/…` only; exclude files with extensions from the matcher. |
| RC-9 | Session ids in Vercel logs | `[Auth] Session invalid or expired: <uuid>` (code path; not in sample) | `verifyAuth` logs the raw session id, which is the bearer credential. | `src/lib/auth-utils.js:31` | **High (security)** | Log a short hash or prefix plus a request id, never the id itself. |
| RC-10 | Real cookie absence on a page navigation | `[Middleware] no cookie → /login (path=/app/members hasCookie=false)` 13:56:46, followed 9 s later by authenticated page loads | **UNVERIFIED.** Most likely one of: iOS home-screen web apps keep a cookie jar separate from Safari; navigation from a different host (preview vs production vs custom domain; the cookie is host-only); or a request right after logout. The logs don't include host/UA. | `lib/session.js:220-234` (host-only cookie) | Medium | Add host, UA class and a request id to the structured logs (Phase 5), then confirm. Use one canonical domain and redirect the others. |
| RC-11 | Wasted or duplicated requests on page load | none | Pages fetch before `/api/auth/me` resolves, then again when identity arrives (members page `identityKey` goes `":"` → `"org:user"`). | `src/app/app/(tenant)/members/page.js:25-28,119-131` | Low | Gate fetches on `status === 'ready'` from the new permission context. |
| RC-12 | Config hygiene | `NODE_ENV was incorrectly set to "development"`; `RECEIPT_QR_SECRET` missing (every receipt view); pg `sslmode` deprecation warning | Vercel env sets `NODE_ENV=development`; `RECEIPT_QR_SECRET` unset; `DATABASE_URL` uses `sslmode=require` | Vercel env vars | Low/Medium (QR seals disabled on all receipts) | Remove `NODE_ENV` from Vercel env, set `RECEIPT_QR_SECRET` (≥32 random bytes), use `sslmode=verify-full`. |
| RC-13 | Minor cookie flag gap | none | `xhaira_must_reset` has no `Secure` flag | `src/app/api/auth/login/route.js:184-190` | Low | Reuse `getSecureCookieOptions()`. |

### Checked and NOT a cause (with evidence)
- **Refresh-token races and rotation:** no refresh tokens exist (`lib/session.js:10`).
- **Middleware dropping refreshed cookies:** middleware never sets cookies (`middleware.ts`).
- **Next.js fetch/route caching of per-user data:** API handlers read `cookies()`, which makes them dynamic. No `force-static`, `revalidate`, `unstable_cache` or `'use cache'` on tenant routes. Client fetches use `cache:'no-store'`. No service worker exists.
- **Client cache keys missing tenant/user:** the only client cache (`members-data-context.js:10-12`) is keyed `orgId:userId`.
- **Cookie size, SameSite=None without Secure:** cookie is 36 B, SameSite=Lax.
- **Region mismatch:** DB is `us-east-1`; Vercel default is `iad1` (same AWS region). Verify in project settings.
- **Pool exhaustion:** `max: 5` per instance through the pooler is reasonable. Not supported by the logs.

## Why mobile is worse
- **Background → idle revoke (RC-5):** timers and heartbeat stop while hidden. After 60 min the first request on resume revokes the session, and the parallel requests that follow all fail.
- **No resume handling (RC-4):** nothing revalidates the session or refetches data on `visibilitychange`, `focus` or `online`. A failed `/api/auth/me` on a flaky network leaves permissions empty until a hard reload.
- **More requests in flight, more pooled backends (RC-1):** each extra concurrent request raises the chance that the `SET` and the query land on different backends.
- **iOS specifics (RC-8, RC-10):** broken apple-touch-icon redirect, and a separate cookie jar for home-screen apps.
- **Errors become "logged out" (RC-6):** slow networks hit cold starts and timeouts more often, and those show up as logouts.

## Decisions (2026-12-19)

- **Migration 1001** (`photo_public_id`) has been applied to production by the Xhaira team. RC-2 is resolved for members, loans and accounts. The report views are still open (see fix 1).
- **Database changes:** Claude writes every schema change as a numbered SQL file in `migrations/` and gives the exact command to run. The Xhaira team runs it. Claude never runs anything against the Xhaira database.
- **Documentation** is Xhaira-scoped: written for Xhaira's own routes, tables, env vars, Vercel project and Neon database, with no generic boilerplate.
- **Android:** a **Capacitor app with the UI bundled inside the APK**, not a shell that loads the hosted site. This makes token-based auth for the app a requirement (see "Impact of the bundled-app decision").

## Prioritized fix plan (Phase 5, awaiting approval)

| Order | Fix | Code scope | Migration file for you to run | Tests |
|---|---|---|---|---|
| 0 | **Ops, Xhaira team:** set `RECEIPT_QR_SECRET` (≥32 random bytes); remove `NODE_ENV` from Vercel env; change `DATABASE_URL` to `sslmode=verify-full` | none | – | – |
| 1 | RC-2 remainder: recreate the report views (`v_monthly_financials`, `v_prospect_pipeline`, and any of the other 5 views `/api/reports` uses that are missing) against the **current** schema, tenant-safe (`security_invoker`). They were defined in `migrations/200_new_architecture.sql`; re-running that file is not safe. | `src/app/api/reports/route.js` only if a view must change shape | `migrations/1002_xhaira_report_views.sql` | read-only check script |
| 2 | RC-2 prevention: `xhaira_schema_migrations` tracking table plus a **read-only** `npm run check:migrations` that lists files not yet applied. No automatic runner; you run the files. | `scripts/check-migrations.mjs`, `package.json` | `migrations/1003_xhaira_schema_migrations.sql` (also backfills applied files ≤1001) | – |
| 3 | RC-1: transaction-scoped tenant context in `db.js` (`BEGIN; SET LOCAL ROLE; set_config(…, true); …; COMMIT`) for the tenant and platform pools. `getPool().query/connect` keep their signatures. | `src/lib/db.js` | none | integration test: parallel queries for two orgs; assert no empty and no cross-org rows. I'll give you a **read-only** script to run first, to confirm the pooler behaviour on your database. |
| 4 | RC-9 + structured logging (request id, user id, org id, auth outcome, host, client type web/app; never session ids or tokens) | `auth-utils.js`, new `src/lib/xhaira-log.js` | none | unit |
| 5 | **Auth core rework**: one `resolveAuth(request)` that accepts the web cookie **or** an app Bearer access token. Also covers RC-6: "couldn't verify" ≠ "not logged in" (503 vs 401). Every API route keeps calling `requireAuth`, which becomes a thin wrapper. | `session.js`, `auth-utils.js`, `current-user.js`, `(tenant)/layout.js` | none yet | unit |
| 6 | RC-5: activity bump awaited via `after()`, throttled to ~60 s | `session.js`, `use-heartbeat.js` | none | unit + Playwright "resume after 30 min" (mocked clock) |
| 7 | RC-3: never cache empty or failed permission loads | `permissions.js` | none | unit |
| 8 | RC-4 + RC-11: `PermissionProvider` with explicit loading/ready/error/unauthenticated states; retry with backoff; revalidate on focus, visibility and reconnect. A single `xhairaFetch` client: 401 → session check once (app: single-flight refresh) → login; network error → backoff and a visible error. Built so the same code runs on web and inside the Capacitor app. | `PermissionProvider.js`, `RoutePermissionGuard.js`, `fetch-client.js` | none | unit + Playwright with mobile emulation and network throttling |
| 9 | RC-7, RC-8, RC-13: manifest, middleware `/app` prefix and matcher, `xhaira_must_reset` Secure flag | `(tenant)/layout.js`, manifest route, `middleware.ts`, login route | none | unit for the middleware matcher |

**Flagged before changing:** fix 5 changes some auth failures from 401 to 503. Fix 8 extends `fetchWithAuth` without breaking existing callers. Playwright becomes a new dev dependency.

## Impact of the bundled-app decision (Phase 6)

A bundled Capacitor app serves its UI from `https://localhost` inside the WebView and calls the Xhaira API on Vercel **cross-origin**. That rules out the HttpOnly cookie for the app and drives these changes:

1. **App token auth (server).** New table `xhaira_app_sessions` holding:
   - short-lived access tokens (~15 min), opaque and stored hashed
   - **rotating refresh tokens** with reuse detection (a reused refresh token revokes the whole token family)
   - device id
   - organization id

   New endpoints `/api/auth/app/login`, `/api/auth/app/refresh` and `/api/auth/app/logout`. Web keeps the cookie session unchanged; both paths go through `resolveAuth` (fix 5). Migration: `migrations/1004_xhaira_app_sessions.sql`.
2. **Refresh-token races now apply**, but only in the app. The client gets single-flight refresh (one refresh at a time, other requests wait for it). The server gets a short grace window so two near-simultaneous refreshes don't trip reuse detection.
3. **Secure storage:** the refresh token lives in the Android Keystore via a secure-storage plugin. The access token stays in memory only. Nothing goes in localStorage.
4. **CORS:** an allow-list containing only the Capacitor origin, Bearer requests only, no credentialed CORS. This happens in middleware/route config for `/api/*`.
5. **Making the UI bundleable** is the largest piece of work. The app build is a static export of the client pages, so pages can't depend on server components:
   - `(tenant)/layout.js` currently does a server-side `getCurrentUser()` + `redirect`. That needs a client-side gate in the app build, while the web build keeps its server check.
   - Every page under `app/(tenant)` needs auditing for server-only imports and dynamic route params (`[id]` pages need client-side routing under static export).

   I'll inventory this before estimating. It may mean a separate `apps/xhaira-mobile` build entry that reuses the components.
6. **Updates:** UI changes ship only with a new APK (or an over-the-air bundle updater, which can be decided later). API changes must stay backward compatible with older installed apps, so the app sends an `X-Xhaira-App-Version` header and the API can reject versions that are too old.
7. **Offline:** the bundled UI opens offline and shows an offline state. API data is never cached on disk.

Deliverable docs, all Xhaira-scoped: `XHAIRA_MOBILE_BUILD.md`, plus updates to `ARCHITECTURE.md` and this report.

## Phase 5 status (branch `xhaira-session-reliability`, 2026-12-19)

| Fix | Status | Commit |
|---|---|---|
| 1 Report views | Migration written; **Xhaira team to run** | `d0be5b3` |
| 2 Migration tracking | Migration + script written; **Xhaira team to run** | `c21e193` |
| 3 RC-1 pooler-safe tenant scoping (+ pool no longer ended on one idle-client error) | Done | `d2fc84b`, `3e2952d` |
| 4–6 RC-5/6/9 auth outages ≠ logout, awaited activity bump, safe logs | Done | `1a7d3b0` |
| 7 RC-3 permission cache | Done | `cbb987b` |
| 8 RC-4/RC-11 client session states, retries, resume | Done | `594775c` |
| 9 RC-7/8/13 manifest, middleware, cookie flag | Done | `fa2bc7d` |

Not yet done: Playwright E2E tests (mobile emulation, throttling, 30-min resume); DB-level integration test for parallel two-tenant queries. Unit tests were written but **not run**: Node.js is not installed on the machine where these changes were made.
