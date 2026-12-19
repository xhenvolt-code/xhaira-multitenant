# Xhaira — Architecture (auth, sessions, tenancy, data flow)

_Written 2026-12-19 from the source at commit `373c535`. Every claim has a file:line reference. Items marked **UNVERIFIED** could not be confirmed from the code alone._

## 1. Stack

| Concern | What is used | Where |
|---|---|---|
| Framework | Next.js **16.1.1**, React **19.2.3**, App Router only (no `pages/`) | `package.json` |
| Backend | ~314 Next.js Route Handlers under `src/app/api/**/route.js` (Node runtime). No server actions found. | `src/app/api` |
| Middleware | `middleware.ts` (Edge), cookie-presence check only | `middleware.ts` |
| Database | PostgreSQL on **Neon**, reached through the **pooler** endpoint (`ep-…-pooler…neon.tech`, see logs) | `src/lib/db.js` |
| DB driver / ORM | `pg` 8.16 `Pool`, raw SQL, **no ORM** | `src/lib/db.js:63` |
| Migrations | 151 raw `.sql` files in `migrations/`, run by hand with ad-hoc scripts (`scripts/run-*.js`). **Nothing runs them on deploy.** | `migrations/`, `scripts/` |
| Auth library | **None — custom.** Opaque server-side session id in an HttpOnly cookie, sessions table in Postgres. **No JWT, no access/refresh tokens, no rotation.** | `src/lib/session.js:1-11` |
| Tenant isolation | Postgres **Row-Level Security** keyed on a connection setting `app.organization_id` | `migrations/956_organization_multitenancy.sql:12-18,74-75` |
| Client state / fetching | No React Query / SWR / Zustand / Redux. Plain `fetch` / `fetchWithAuth` in `useEffect`, React context for permissions | `src/lib/fetch-client.js`, `src/components/providers/PermissionProvider.js` |
| Deployment | Vercel. No `vercel.json`; `next.config.mjs` has only `prerenderEarlyExit:false`. Function region not pinned in repo (Vercel default `iad1`, same AWS region as the Neon DB `us-east-1` — **UNVERIFIED**, check project settings). | `next.config.mjs` |
| Tests | `node --test test/*.test.js` (7 unit files, finance logic only). No auth, session or E2E tests. | `test/` |
| PWA | `public/manifest.json` + per-tenant dynamic manifest at `/api/organization/manifest`. **No service worker.** | `src/app/layout.js:31`, `src/app/app/(tenant)/layout.js:7-9` |

## 2. Folder map

```
middleware.ts                 Edge: redirect /app/* to /login if no xhaira_session cookie
src/app/
  layout.js                   Root layout: ThemeProvider > PermissionProvider > NavigationWrapper > LayoutClient
  layout-client.js            Client shell; starts presence heartbeat (useHeartbeat) on EVERY page
  login/ register/ setup-password/ verify/ docs/   Public pages
  app/(tenant)/layout.js      Server auth gate (getCurrentUser → redirect /login) + RoutePermissionGuard
  app/(tenant)/**             ~60 tenant modules (members, loans, finance, …), mostly 'use client' pages
  app/platform/**             Xhenvolt platform console (separate cookie + DB role)
  api/**/route.js             REST handlers: requireAuth()/verifyAuth() → runWithOrganizationContext → SQL
src/lib/
  session.js                  create/get/revoke sessions, cookie options, idle timeout
  auth-utils.js               verifyAuth / requireAuth / requireAdmin (used by most API routes)
  current-user.js             getCurrentUser() for server components/layouts
  db.js                       pg Pool + "tenant-aware" wrapper that SETs role + org id per checkout
  organization-context.js     AsyncLocalStorage holding the current organization id
  permissions.js              RBAC loading + 5-min in-memory permission cache
  navigation-config.js        route → required permission map (used by RoutePermissionGuard)
  platform/auth.js            platform-console session (xhaira_platform_session)
src/components/providers/PermissionProvider.js   client permission context (one /api/auth/me call)
src/components/layout/RoutePermissionGuard.js    client route guard → /app/unauthorized
migrations/                   SQL schema, RLS policies, SECURITY DEFINER lookup functions
```

## 3. Cookies and tokens (complete inventory)

| Name | Set at | Flags | Size | Read by |
|---|---|---|---|---|
| `xhaira_session` | `api/auth/login/route.js:179`, `api/auth/register/route.js:171` (options from `lib/session.js:220-234`) | HttpOnly; Secure in prod; SameSite=Lax; Path=/; Max-Age 7 d; no Domain (host-only) | 36 B (UUID) | `middleware.ts:37`, `lib/auth-utils.js:22`, `lib/current-user.js:22`, `api/auth/me:21`, `api/auth/logout:19`, `api/auth/sessions:20,36`, `api/auth/setup-password:25` |
| `xhaira_session` (clear) | `api/auth/logout/route.js:70` | Max-Age 0 | – | – |
| `xhaira_must_reset` | `api/auth/login/route.js:184`; cleared `api/auth/setup-password/route.js:100` | HttpOnly; SameSite=Lax; Path=/; 7 d; **no Secure flag** | 1 B | `middleware.ts:44` |
| `xhaira_platform_session` | `api/platform/auth/route.js:56,80`; cleared `:96` | HttpOnly; Secure in prod; SameSite=Strict; 8 h | token | platform routes |

No cookie is anywhere near 4 KB. No `Domain` attribute is set, so each host (preview URL, `*.vercel.app`, custom domain, `www` vs apex) has its **own** session; logging in on one does not log you in on another. Nothing in `localStorage` holds auth (`Navbar.js:147` removes a legacy `auth_token` key that nothing writes).

## 4. Session lifecycle — every create/read/refresh/revoke/delete

| Operation | Location |
|---|---|
| **Create** (UUID, 7-day absolute expiry, 60-min idle timeout) | `lib/session.js:27-49` |
| **Read/validate** (SECURITY DEFINER `lookup_session_details`, then org status, then idle check) | `lib/session.js:57-109`; SQL `migrations/977_xhenvolt_platform_control.sql:197-214` |
| **"Refresh"** = sliding `last_activity` bump, **fire-and-forget, not awaited** | `lib/session.js:86-88` → `updateSessionActivity` `:116-135` |
| **Revoke on idle** (>60 min since `last_activity`) — done *inside a read* | `lib/session.js:76-82` |
| Revoke one / all-except | `lib/session.js:266-305` |
| Delete (logout) | `lib/session.js:178-185`, called from `api/auth/logout/route.js:30` |
| Delete all for user | `lib/session.js:191-198` |
| Cleanup expired | `lib/session.js:204-214` (no scheduler found that calls it) |

There is **no token refresh endpoint and no refresh token**. The only "refresh" is the sliding `last_activity` timestamp.

## 5. Tenant resolution and isolation

- **Source of truth:** `sessions.organization_id`. There is no subdomain/path/header tenant; the tenant is whatever organization the session row belongs to. A user belongs to exactly one organization (`users.organization_id`). There is **no tenant switch** feature.
- **Carried per request** in Node `AsyncLocalStorage` (`lib/organization-context.js`): `verifyAuth` / `getSession` call `enterOrganizationContext(session.organizationId)` (`lib/session.js:73`, `lib/auth-utils.js:35`, `lib/current-user.js:35`).
- **Enforced in Postgres** by RLS: every tenant table has `FORCE ROW LEVEL SECURITY` and policy `organization_id = current_organization_id()` (`migrations/956…:74-75`), where `current_organization_id()` reads `current_setting('app.organization_id')` (`:12-18`). If the setting is empty the function returns NULL, so **queries return zero rows instead of failing**.
- **How the setting gets onto the connection:** `db.js:141-170`. On every pool checkout it runs three separate statements: `SET ROLE xhaira_runtime`, `SELECT set_config('app.organization_id', $1, false)` (session-scoped, `is_local=false`), then the caller's query, then two more statements to reset. **None of this is inside a transaction.** See root cause RC-1.

## 6. Roles and permissions

- **Model:** `users → staff → staff_roles → roles → role_permissions → permissions(module, action)`, with fallback `users.role_id / users.role → roles` (`lib/permissions.js:83-117`). Permission strings are `module.action`; `*` and `role='superadmin'` grant everything.
- **Server load and cache:** `getCachedPermissions` loads permissions, hierarchy, authority, data scope and department in parallel and caches the result **per serverless instance for 5 minutes**, keyed `orgId:userId`, **including an empty result** (`lib/permissions.js:28-54`).
- **Server checks:** API routes call `requireAuth` plus permission helpers from `lib/permissions.js` / `lib/rbac*.js`.
- **Client load:** `PermissionProvider` is mounted in the **root** layout and calls `/api/auth/me` **once, on mount** (`PermissionProvider.js:56-58`). On any failure it sets `user=null, permissions=[]` and `loading=false` (`:38-40,51-53`). It never retries, never revalidates on focus or visibility, and has no error state.
- **Client checks:** `hasPermission` returns false when `user` is null (`:65`). `PermissionGate` hides content. `PermissionGuard` and `RoutePermissionGuard` redirect to `/app/unauthorized` when not allowed (`RoutePermissionGuard.js:62-65`).

## 7. Request lifecycles

### 7.1 Login
```mermaid
sequenceDiagram
  participant B as Browser (LoginForm)
  participant API as /api/auth/login
  participant DB as Postgres (Neon pooler)
  B->>API: POST email+password
  API->>DB: find user, bcrypt compare
  API->>DB: INSERT sessions (org ctx) [session.js:35]
  API->>DB: presence updates (errors swallowed)
  API-->>B: 200 + Set-Cookie xhaira_session (HttpOnly, Lax, 7d)
  B->>B: window.location.replace('/app/dashboard') (full reload)
```

### 7.2 Protected page load (e.g. /app/members)
```mermaid
sequenceDiagram
  participant B as Browser
  participant MW as middleware.ts (Edge)
  participant L as app/(tenant)/layout.js (RSC)
  participant DB as Postgres
  B->>MW: GET /app/members (+cookie?)
  alt no cookie
    MW-->>B: 307 /login?next=/app/members
  else cookie present
    MW->>L: next()
    L->>DB: lookup_session_details(id)
    alt null / idle >60m / DB error (caught → null)
      L-->>B: redirect /login  ("[AppLayout] No valid session found")
    else ok
      L->>DB: bump last_activity (NOT awaited)
      L-->>B: HTML + <link rel=manifest href=/api/organization/manifest>
      B->>B: hydrate; PermissionProvider already mounted (root layout)
    end
  end
```

### 7.3 Client data fetch (load members)
```mermaid
sequenceDiagram
  participant P as members/page.js
  participant API as /api/members
  participant DB as Postgres (pooler, transaction mode)
  P->>API: fetchWithAuth (immediately, even before /api/auth/me resolves)
  API->>DB: lookup_session_details
  API->>DB: SET ROLE xhaira_runtime        (statement 1)
  API->>DB: set_config(app.organization_id) (statement 2)
  API->>DB: SELECT … FROM members m …      (statement 3, RLS)
  Note over DB: in transaction pooling 1–3 may run on DIFFERENT server connections
  alt column missing (migration 1001 not applied)
    API-->>P: 500 → page shows error + Retry
  else org setting missing on that backend
    API-->>P: 200, data: [] (RLS filtered everything)
  end
```

### 7.4 Permission check
```mermaid
sequenceDiagram
  participant PP as PermissionProvider (root)
  participant ME as /api/auth/me
  participant C as permissions.js cache (per instance, 5 min)
  PP->>ME: once, on first mount
  ME->>C: getCachedPermissions(org:user)
  alt cache miss
    C->>C: query role_permissions (RLS) → maybe [] if org ctx lost
    C->>C: cache result (EVEN IF EMPTY) for 5 min
  end
  ME-->>PP: permissions[]
  alt fetch failed / 401 / network error
    PP->>PP: user=null, permissions=[], loading=false (no retry, ever)
  end
  PP->>PP: RoutePermissionGuard → /app/unauthorized if not allowed
```

### 7.5 Session "refresh" and expiry
```mermaid
sequenceDiagram
  participant T as Tab (mobile, backgrounded)
  participant API as any API route
  participant DB as Postgres
  Note over T: heartbeat stops on hidden (use-heartbeat.js:53-56)
  T->>T: … 60+ minutes in background …
  T->>API: resume: N parallel requests
  API->>DB: lookup_session_details → lastActivity 61 min ago
  API->>DB: UPDATE sessions SET is_revoked=true   [session.js:80]
  API-->>T: 401 for every request
  Note over T: no 401 handling, PermissionProvider keeps stale user,<br/>lists render error/empty, next navigation → /login
```
