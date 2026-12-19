# Xhaira — Permissions, MarzPay and Transaction Fees Audit (Phase 1)

Date: 2026-12-19 · Audited code: branch `xhaira-session-reliability` at `7b35a63` (not yet merged into `main`).
Scope: Phase 1 only — **no code or database changes were made.** Production was read with four read-only
`SELECT` queries (permission catalog, role sizes, RBAC audit events). No secrets were printed.

Every finding cites `file:line` against the audited commit.

---

## 0. Executive summary

| # | Problem from the brief | Root cause found |
|---|---|---|
| 1 | Permissions too coarse; only superadmin can take a member photo | **20 code checks use `members.manage`, which does not exist in production's permission catalog** (nor in any migration). `accounts.manage`, `payments.view` and `payments.create` are also missing. Every endpoint gated on them is therefore superadmin-only, because superadmin skips the check (`src/lib/permissions.js:553`). Member photo, profile edit, documents, account opening, trash and restore all sit behind `members.manage`. |
| 2 | Granting one permission replaces the whole set (50 → 1) | `/app/admin/roles` saves the **whole checklist** through `PUT /api/admin/roles/[roleId]`, which runs `replaceRolePermissions` (DELETE all, then INSERT the posted list) at `src/lib/rbac-tenant.js:31-44`. The checklist starts as `[]` and is **not reset or guarded while the role's permissions load**, and **load failures are swallowed** (`src/app/app/(tenant)/admin/roles/page.js:73-89`). A slow or failed load followed by one tick posts `[thatOne]`, so 50 becomes 1. There is no version check, so concurrent admins silently overwrite each other. Staff→role has the same replace pattern: every staff edit re-posts the role list (`src/app/app/(tenant)/staff/page.js:306-311`). |
| 3 | No real MarzPay wallet management in the platform console | The platform console (`/app/platform`) has dashboard, institutions, transactions, fees, funding, audit and admins, but **no MarzPay API calls at all**. The MarzPay client (`src/lib/payments/marzpay.js`) implements only 5 of MarzPay's 36 documented endpoints. Balance, balance history, transaction listing, webhook management and account settings are all unimplemented. |
| 4 | No layered transaction fees | A layered **calculator** exists (`src/lib/payments/transaction-fees.js`) with a versioned config table (`transaction_fee_configurations`), but it is **only used by the platform fee-preview page**. Real deposits use a separate per-organization 3% `sacco_configurations` rule (`src/lib/payments/settlement-account.js:72-87`). Its order is org → platform → MarzPay (the brief wants MarzPay → org → platform). It supports percentages only, with no tiers or flat bands, although MarzPay's own withdrawal pricing is flat-tiered. |

Additional security findings, outside the four problems, are listed in §7.

---

## (a) Current authorization map

### a.1 Where roles and permissions are defined

| Object | Definition | Notes |
|---|---|---|
| `public.roles` | `migrations/967_organization_scoped_rbac.sql:10-28` | Per-organization (`organization_id`). Has `is_system`, `hierarchy_level`, `authority_level`, `data_scope` (OWN/DEPARTMENT/GLOBAL), `is_active`. Unique names per organization (`:93`). |
| `public.permissions` | `967_…sql:30-41` | **Global catalog** of `module` + `action` (unique `:97`), `name`, `route_path`, `method`. No scope, risk level or platform flag. |
| `public.role_permissions` | `967_…sql:43-50` | Has `organization_id`. **Unique `(role_id, permission_id)`** (`:99`). There is no version column and no grant/deny flag. |
| `public.staff_roles` | earlier migrations (`935_rbac_staff_role_repair.sql`) | Staff↔role, many-to-many, unique `(staff_id, role_id)`. |
| `users.role` / `users.role_id` | legacy columns | `users.role` is a **text** field. `'superadmin'` in it is what makes a user superadmin (`src/lib/current-user.js:56-66`, `src/lib/auth-utils.js:44`). |
| `rbac_audit_logs` | used by `src/lib/rbac-audit.js:147-178` | Records action plus a `permissionCount`, but **not the before/after diff**. |
| RLS | `967_…sql:389-403` | `roles` and `role_permissions` are FORCE RLS by `current_organization_id()`. `permissions` is SELECT-only for `xhaira_runtime`, so organizations cannot alter the catalog (`src/app/api/admin/permissions/route.js:25-36`). |
| Seeds | `967_…sql:139-166` (25 base permissions), `990_loan_permissions.sql:18-19`, `994_…sql:138`, `1000_…sql:121`, plus older `201_rbac.sql`, `600_enterprise_rbac.sql`, `930_…`, `935_…` | **No migration seeds `members.view/create/update/delete/manage`.** `993_community_beneficiary_registry.sql:175` *reads* `members.view` and assumes it exists. |
| No user-level grants | — | There is **no `user_permissions` table** and no per-user grant or deny. A user's permissions come only from their roles. `GET /api/admin/user-permissions/[userId]` is read-only. |
| Legacy static matrix | `src/lib/permissions.js:705-789` (`PERMISSION_MATRIX` `:705`, `ROLE_HIERARCHY` `:782`) plus `canAccess(user, resource, action)` `:798` | Dead weight: FOUNDER/ADMIN/… roles that no longer exist. A second `canAccess(user, permission)` lives in `src/lib/rbac.js:71`, so **there are two different `canAccess` functions.** |

**Production snapshot (read-only, 2026-12-19):** 100 catalog permissions, 29 role rows (11 global template rows with 0 grants), 632 grants across 3 organizations. Organization role sizes: superadmin 88, chief_executive_office 87, Director 67, Manager 60, loan_officer 44, viewer 31, Accountant 27, Board Member 24, Loan Officer 24, Teller 22, loans_officer 17, programs_officer 16, admin 15, community_projects_officer 8, staff 6, user 6, tester 2.
Present in the catalog: `members.view/create/update/delete`, `accounts.view/create/update/delete`, `loans.view/create/approve/manage`, `finance.view/create/manage`, `roles.manage`.
**Missing from the catalog: `members.manage`, `accounts.manage`, `payments.view`, `payments.create`.**

### a.2 How permissions are assigned

| Path | Code | Semantics |
|---|---|---|
| Role → permissions, full checklist | `PUT /api/admin/roles/[roleId]` `src/app/api/admin/roles/[roleId]/route.js:157-159` | **Replace** (see b) |
| Role → permissions, full checklist | `POST /api/admin/roles/[roleId]/permissions` `…/permissions/route.js:70` | **Replace** (not called by any UI) |
| Role → permissions, single toggle | `PATCH /api/admin/roles/[roleId]/permissions` `…/permissions/route.js:141-153` | Additive and safe (INSERT … ON CONFLICT DO NOTHING / DELETE one) |
| New role | `POST /api/admin/roles` `src/app/api/admin/roles/route.js:93` | Replace on an empty role, so harmless |
| Staff → roles | `POST /api/admin/staff/[staffId]/roles` `src/app/api/admin/staff/[staffId]/roles/route.js:104-119` | **Replace** (DELETE all, then INSERT) |
| Staff → one role removed | `DELETE /api/admin/staff/[staffId]/roles` `:180-185` | Single delete |
| Staff primary role swap | `PATCH /api/staff` `src/app/api/staff/route.js:470-484` | Swaps old `role_id` for new in `staff_roles` |
| User role (legacy) | `/api/admin/users/*`, `/api/admin/staff/create-with-account` | Sets `users.role_id`. `staff/[staffId]/roles/route.js:132` forces `users.role = 'user'` |

### a.3 How permissions are loaded

* Server: `loadUserPermissionsFromDB` `src/lib/permissions.js:102-135`. Primary path is users→staff→staff_roles→roles(active)→role_permissions→permissions. If that returns nothing, it falls back to `users.role_id` / `users.role` name.
* Cache: in-process, 5-minute TTL, keyed `org:user`. Empty sets are not cached and concurrent loads are deduped (`:25-70`, from the reliability branch). `invalidateAllPermissionCaches()` is per-process only, so **other serverless instances keep stale grants for up to 5 minutes.**
* Client: `/api/auth/me` (`src/app/api/auth/me/route.js:97-130`) returns `permissions` (`['*']` for superadmin) to `PermissionProvider`.

### a.4 How permissions are checked

| Layer | Code | Rule |
|---|---|---|
| API | `requirePermission(request, 'module.action')` `src/lib/permissions.js:524-583` | **Exact match** on `module.action`. Superadmin bypass at `:553`. |
| API with hierarchy | `requirePermissionWithHierarchy` `:586`, `assertAuthorityOver` `:1078`, `requirePermissionAndAuthority` `:1100` | Authority-level comparison, with superadmin bypass at `:597` and `:1080` |
| Data scope | `getUserScopeInfo` `:300`, `buildDataScopeFilter` `:268` | OWN / DEPARTMENT / GLOBAL per role. **Applied only where a route opts in.** |
| UI | `PermissionProvider` `src/components/providers/PermissionProvider.js:142-175` | `hasPermission` (exact), `hasAnyPermission`, and `hasModuleAccess` (**any action in the module**). Superadmin bypass at `:145, :158, :171`. |
| Route guard | `RoutePermissionGuard` `src/components/layout/RoutePermissionGuard.js:37-66` | Allows a route when the user has the **exact permission OR any permission in the module** (`:60`). This is coarser than the API, so pages render whose APIs then return 403. It also exempts `/app/settings/*` and `/app/dashboard` (`:24-29`). |
| Route → permission map | `getRoutePermission` `src/lib/navigation-config.js:376`. Entries such as `:82-84` (`/app/members` → `members.view`) and `:258-259` (member-field and member-document settings use `members.view` while their writes need superadmin) | — |
| Sidebar | `src/components/layout/Sidebar.js:110` | Superadmin sees all; others are filtered by nav permission |
| Middleware | `middleware.ts:66-68` | Lets **all `/api/*`** through. API protection is entirely per-route. |
| RLS | tenant isolation only | RLS does **not** enforce permissions; it only isolates organizations. |
| Platform console | `src/lib/platform/guard.js:15-22` | Separate `platform_admins` table and session. `write` requires `role = 'super_admin'` plus a same-origin check. Fully separate from organization RBAC, which is correct. |
| `authorization-engine.js` | `src/lib/authorization-engine.js:148-221` | A third, parallel model (`isSuperadmin`, module lists). |

### a.5 Every hardcoded role check (111 occurrences in 57 files)

`role === 'superadmin'` / `is_superadmin` / `role === 'admin'` checks. Each must become a permission key in Phase 2.

| File:line | Check | Proposed key |
|---|---|---|
| `src/lib/permissions.js:146, 553, 597, 801, 1037, 1080` | superadmin bypass | the `org.superadmin` role holds `*` and no code branch is needed |
| `src/lib/rbac.js:28` | superadmin bypass | same |
| `src/lib/auth-utils.js:44, 50, 70, 145, 179` | derives `is_superadmin`; `requireAdmin` = superadmin or `admin` | `can()` |
| `src/lib/authorization-engine.js:148-168, 187, 221` | superadmin | same |
| `src/lib/current-user.js:65-66` | superadmin from `users.role` | same |
| `src/components/providers/PermissionProvider.js:145, 158, 171` | UI bypass | same |
| `src/components/layout/RoutePermissionGuard.js:43`, `Sidebar.js:110`, `MobileBottomNav.js:29`, `Navbar.js:434, 453` | UI bypass / label | same |
| `src/app/api/admin/debug/route.js:13` | superadmin only | `platform.debug.view` (platform only) |
| `src/app/api/admin/arch-issues/route.js:47` | superadmin | `platform.diagnostics.view` |
| `src/app/api/admin/staff/create-with-account/route.js:54`, `staff/[staffId]/create-account/route.js:84`, `staff/[staffId]/roles/route.js:82, 87`, `users/create/route.js:89`, `users/route.js:18, 103`, `users/[userId]/route.js:65, 102`, `users/available-roles/route.js:21`, `src/app/api/staff/route.js:203` | only superadmin may assign `admin`; superadmin cannot be assigned | `org.roles.assign` + `org.roles.assign_privileged` + an authority rule |
| `src/app/api/admin/user-permissions/[userId]/route.js:38, 71, 98` | superadmin → `*` | `can()` |
| `src/app/api/auth/me/route.js:97, 118, 179` | superadmin → `*` | `can()` |
| `src/app/api/activity/route.js:14, 67` | superadmin sees all activity | `org.activity.view` scope=organization |
| `src/app/api/approvals/[id]/route.js:41, 99` | superadmin may act on any approval | `org.approvals.decide` |
| `src/app/api/backups/route.js:174`, `backups/restore/route.js:56` | superadmin / admin | `platform.backups.manage` |
| `src/app/api/comments/route.js:129, 161` | author or superadmin may edit or delete | `org.comments.moderate` |
| `src/app/api/communication/participants/route.js:37` | `role !== 'admin'` | `org.communication.manage` |
| `src/app/api/dashboard/route.js:361, 392` | superadmin sees all widgets | per-widget keys |
| `src/app/api/docs/route.js:30, 57`, `docs/[id]/route.js:51, 98` | superadmin | `org.docs.manage` |
| `src/app/api/finance/account-mutations/route.js:51` | `perm.isSuperadmin` | `finance.accounts.mutate` (sensitive) |
| `src/app/api/groups/[id]/route.js:79, 128` | superadmin edits or deletes groups | `members.groups.update` / `.delete` |
| `src/app/api/ledger/route.js:67` | superadmin / admin | `finance.ledger.view` |
| `src/app/api/member-document-configs/route.js:25` | superadmin only | `members.settings.documents.manage` |
| `src/app/api/member-field-configs/route.js:49` | superadmin only (after `finance.manage`!) | `members.settings.fields.manage` |
| `src/app/api/org/approvals/route.js:133` | superadmin overrides rank | `org.approvals.override` |
| `src/app/api/org/structure/route.js:75` | superadmin / admin | `org.structure.manage` |
| `src/app/api/presence/status/route.js:54` | superadmin / admin | `org.presence.view` |
| `src/app/api/sacco-configurations/route.js:56, 69` | superadmin only | `org.settings.sacco.manage` |
| `src/app/api/savings/route.js:139` | superadmin / admin may `force` | `finance.savings.force_post` (sensitive) |
| `src/app/api/system-logs/route.js:14, 46` | superadmin / admin | `org.system_logs.view` |
| `src/app/api/auth/sessions/route.js:43` | superadmin sees all sessions | `org.sessions.view_all` |
| `src/app/api/staff/route.js:72, 104, 190, 248, 408, 423` | superadmin treated as CEO / manager | data rule. Keep it, keyed on the role flag rather than the name. |
| `src/app/app/(tenant)/admin/role-permissions/page.js:233`, `admin/access-simulator/page.js:159`, `admin/authority-inspector/page.js:105`, `admin/users/[userId]/page.js:141, 381`, `dashboard/page.js:97, 139, 143`, `docs/issues/page.js:67`, `docs/page.js:245`, `docs/[id]/page.js:84`, `staff/page.js:372`, `src/app/docs/architecture/page.js:9-11`, `src/components/auth/RegisterForm.js:53` | UI superadmin gates | matching keys |

The full grep output is reproducible with:
`grep -rnE "role\s*[!=]==?\s*['\"](superadmin|admin)['\"]|is_superadmin|isSuperadmin|isSuperAdmin" src middleware.ts`

---

## (b) Exact cause of the overwrite bug

### b.1 Role → permissions (the "50 becomes 1" path)

**UI** `src/app/app/(tenant)/admin/roles/page.js` (route `/app/admin/roles`, nav entry `src/lib/navigation-config.js:235`):

1. `rolePermissions` starts as `[]` (`:30`).
2. `selectRole(role)` (`:73-89`) sets `selectedRole` **immediately**, so the checklist renders and is clickable. It then fetches `GET /api/admin/roles/{id}`. It:
   * does **not** clear `rolePermissions` before the fetch, so for a moment the previous role's list shows under the new role's name;
   * on `!data.success` (401, 403, 500, or a 503 during an auth blip) **does nothing**: no error and no disabled state;
   * on a thrown error only calls `console.error` (`:86-88`).
3. A click toggles locally in `togglePermission` (`:198-200`).
4. **Save** `savePermissions` (`:91-112`) sends the **entire** local array, `permission_ids: rolePermissions`, through `PUT /api/admin/roles/{id}`. It sends this **even when the admin only edited hierarchy, authority, department or alias**. It ignores the response, with no `res.ok` or `success` check, and shows no confirmation.

**API** `src/app/api/admin/roles/[roleId]/route.js:62-190`: `permission_ids` present → `replaceRolePermissions(client, roleId, org, ids)` (`:157-159`).

**DB write** `src/lib/rbac-tenant.js:19-46`:
```
DELETE FROM role_permissions WHERE role_id=$1 AND organization_id=$2      -- :31-34
INSERT INTO role_permissions … WHERE p.id = ANY($3)                        -- :35-44
```
**Failure sequence:** the admin opens a role with 50 grants → the load fails or is slow (state still `[]`) → the admin ticks 1 permission → Save → `permission_ids=[x]` → DELETE 50, INSERT 1. **Result: 50 becomes 1.**
The same happens with a stale list from the previously selected role, which can grant the wrong role's permissions.

**Aggravating factors**
* No optimistic concurrency. The `FOR UPDATE` row lock (`:83-86`) serializes writes but does not detect a stale base, so two admins' saves are last-write-wins.
* The audit record holds only `permissionCount` (`:162-169`), not the removed or added IDs. Production `rbac_audit_logs` shows 6 `role_updated` events (2026-12-07 to 2026-12-19, counts 3–18), but **the before-count cannot be recovered from the log**, so past overwrites cannot be proven or undone from audit data.
* `POST /api/admin/roles/[roleId]/permissions` (`…/permissions/route.js:41-101`) exposes the same replace semantics. No UI calls it today.
* The safe path already exists: `/app/admin/role-permissions` uses the single-toggle `PATCH` (`src/app/app/(tenant)/admin/role-permissions/page.js:154-179`). That page is superadmin-only in the UI (`:233`) while its API needs only `roles.manage`. Admins with `roles.manage` are therefore pushed to the dangerous `/app/admin/roles` page.
* System roles (`is_system`, e.g. organization `admin` with 15 grants) cannot be edited at all (`route.js:91-94`).

### b.2 Staff (user) → roles

**UI** `src/app/app/(tenant)/staff/page.js`:
* `startEdit` seeds `selectedRoleIds` from the list row's `assigned_roles` (`:340-351`). The source query is `src/app/api/staff/route.js:30-40`. The CEO synthetic row returns a fake id `organization-director-role-…` (`:99, :112`), which then fails UUID validation on save.
* `submit`: the "at least one role" check is **inside `if (!editId)`** (`:262-279`), so edits skip it. The guard `selectedRoleIds.length >= 0` is **always true** (`:306`), so **every staff edit (a phone number, say) re-posts the full role list** through `POST /api/admin/staff/{id}/roles` (`:308-311`).

**API/DB** `src/app/api/admin/staff/[staffId]/roles/route.js:104-119`: `DELETE FROM staff_roles WHERE staff_id=…`, then INSERT each. It also overwrites `users.role='user'`, `role_id` and `authority_level` (`:126-134`).
**Failure sequence:** a stale list (a role added elsewhere after the page loaded), or an edit with all roles unticked → roles silently replaced or removed.

### b.3 User → permission (direct)
There is no direct path: there is no user-level grant table or API. `GET /api/admin/user-permissions/[userId]` (`src/app/api/admin/user-permissions/[userId]/route.js`) is read-only. Phase 2 adds direct grants and denies.

---

## (c) Inventory: routes, pages, tabs, buttons, endpoints (focus: `/members`)

Legend for **Effective today**: "superadmin-only" means the required key is missing from the production catalog, so only the bypass passes.

### c.1 Pages

| Page | Guard today | Effective today | Proposed key |
|---|---|---|---|
| `/app/members` (`src/app/app/(tenant)/members/page.js`) | nav + route guard `members.view` (`navigation-config.js:82`) | any role with any `members.*` (module-level guard) | `members.member.view` |
| ↳ tab **Members** (`page.js:189`) | — | — | `members.member.view` |
| ↳ tab **Groups** (`page.js:190`) | `/api/groups` | — | `members.group.view` |
| ↳ button **Register member** (`page.js:180`) → `MemberRegistrationForm` | none in UI | — | `members.member.create` |
| ↳ button **Move to trash** (`page.js:150, 352-354`) | none in UI | superadmin-only | `members.member.trash` |
| `/app/members/trash` (`trash/page.js`) | route guard `members.view` | list superadmin-only | `members.trash.view` |
| ↳ **Restore** (`trash/page.js:35`) | — | superadmin-only | `members.member.restore` |
| ↳ **Delete permanently** (`trash/page.js:55`) | — | superadmin-only | `members.member.purge` (sensitive) |
| `/app/members/[id]` (`members/[id]/page.js`) | route guard `members.view` | — | `members.member.view` |
| ↳ header **Edit** (`:449`) | none in UI | superadmin-only on save | `members.profile.update` |
| ↳ **Print receipt** link (`:460`) | — | — | `finance.receipts.print` |
| ↳ tab **Profile** (`:33, :507`) | — | — | `members.profile.view` |
| ↳↳ **Member photo** section, take or upload photo (`:509`, `MemberPhotoEditor.js:122`) | `hasPermission('members.manage')` | **superadmin-only** | `members.photo.capture` (camera) + `members.photo.upload` (file) |
| ↳↳ remove photo (`MemberPhotoEditor.js:146`) | same | superadmin-only | `members.photo.delete` |
| ↳↳ view photo | `GET …/photo` needs `members.view`, `loans.view` or `accounts.view` | ok | `members.photo.view` |
| ↳↳ phone **Verify with MarzPay** (`:585-596`) | unauthenticated API (§7) | — | `members.kyc.phone_verify` |
| ↳ tab **Accounts** (`:797`) | — | — | `members.accounts.view` |
| ↳↳ **Open Account** (`:799-805`, `:321`) | `hasPermission('members.manage')` | superadmin-only | `members.accounts.open` |
| ↳↳ **Deposit** / **Withdraw** (`:875-880`, `:342-360` → `POST /api/savings`; MarzPay via `TransactionModeDialog`) | API `finance.manage` | finance.manage holders | `finance.deposit.cash.create`, `finance.withdrawal.cash.create`, `finance.deposit.mobile_money.create`, `finance.withdrawal.mobile_money.create` |
| ↳↳ **Ledger / statement** (`:389, :402`) | `members.view` | — | `members.accounts.statement.view` |
| ↳ tab **Documents** (`:929-950`) | — | — | `members.documents.view` |
| ↳↳ **Upload privately** (`:287`) | API `members.manage` | superadmin-only | `members.documents.upload` |
| ↳↳ **Download** | API `members.manage` | superadmin-only | `members.documents.download` (sensitive, audited) |
| ↳ tab **Audit Trail** (`:957`) | `members.view` | — | `members.audit.view` |
| `MemberRegistrationForm` photo on create (`MemberRegistrationForm.js:92, :167`) | photo POST needs `members.manage` | **create works, but the photo silently fails for non-superadmins** | `members.photo.capture` |
| `/app/settings/member-fields` | nav `members.view` (`:258`); API PUT `finance.manage` **and** superadmin | superadmin-only | `members.settings.fields.manage` |
| `/app/settings/member-documents` | nav `members.view` (`:259`); API PUT superadmin | superadmin-only | `members.settings.documents.manage` |

### c.2 Member endpoints

| Endpoint | File:line | Today | Proposed |
|---|---|---|---|
| `GET /api/members` | `src/app/api/members/route.js:11-13` | `members.view` | `members.member.view` (+ scope) |
| `POST /api/members` | `:106-108` | `members.create` | `members.member.create` |
| `GET /api/members/search` | `members/search/route.js:13-15` | `members.view` | `members.member.view` |
| `GET /api/members/trash` | `members/trash/route.js:6-8` | `members.manage` ✗ | `members.trash.view` |
| `GET /api/members/[id]` | `members/[id]/route.js:10-12` | `members.view` | `members.member.view` |
| `PUT /api/members/[id]` | `:59-61` | `members.manage` ✗ | `members.profile.update` (+ `members.kyc.update` for ID fields) |
| `DELETE /api/members/[id]` | `:200-202` | `members.manage` ✗ | `members.member.trash` |
| `DELETE /api/members/[id]/trash` | `members/[id]/trash/route.js:8-10` | `members.manage` ✗ | `members.member.trash` |
| `PATCH /api/members/[id]/trash` | `:40-42` | `members.manage` ✗ | `members.member.restore` |
| `DELETE /api/members/[id]/permanent` | `members/[id]/permanent/route.js:10-11` | `members.manage` ✗ | `members.member.purge` |
| `GET /api/members/[id]/photo` | `members/[id]/photo/route.js:58-62` | members/loans/accounts `.view` | `members.photo.view` |
| `POST /api/members/[id]/photo` | `:22-37, :78` | `members.manage` ✗ or `accounts.manage` ✗ or `loans.manage` (only for members with a loan) | `members.photo.upload` / `.capture` |
| `DELETE /api/members/[id]/photo` | `:116` | same | `members.photo.delete` |
| `GET /api/members/[id]/accounts` | `members/[id]/accounts/route.js:8-10` | `members.view` | `members.accounts.view` |
| `POST /api/members/[id]/accounts` | `:52-54` | `members.manage` ✗ | `members.accounts.open` |
| `GET /api/members/[id]/accounts/[accountId]/ledger` | `…/ledger/route.js:9` | `members.view` | `members.accounts.statement.view` |
| `GET /api/members/[id]/audit` | `members/[id]/audit/route.js:7-9` | `members.view` | `members.audit.view` |
| `GET /api/members/accounts/summary` | `members/accounts/summary/route.js:8-12` | `finance.view` or `members.view` | `members.accounts.view` |
| `GET/POST /api/member-documents` | `member-documents/route.js:39-41, 101-103` | `members.manage` ✗ | `members.documents.view` / `.upload` |
| `GET /api/member-documents/[id]/download` | `…/download/route.js:24-26` | `members.manage` ✗ | `members.documents.download` |
| `GET/PUT /api/member-document-configs` | `member-document-configs/route.js:8-10, 21-25` | view / manage ✗ + superadmin | `members.settings.documents.view` / `.manage` |
| `GET/PUT /api/member-field-configs` | `member-field-configs/route.js:29-31, 45-49` | view / `finance.manage` + superadmin | `members.settings.fields.view` / `.manage` |
| `GET/POST /api/member-transfers` | `member-transfers/route.js:9-11, 61-63` | `finance.view` / `finance.manage` | `finance.transfer.view` / `.create` |
| `GET/POST /api/savings` | `savings/route.js:17, 78` | `finance.view` / `finance.manage` | `finance.deposit.*` / `finance.withdrawal.*` |

### c.3 Other money endpoints (current → proposed)

| Endpoint | File:line | Today | Proposed |
|---|---|---|---|
| `GET/POST /api/mobile-money/transactions` | `mobile-money/transactions/route.js:25-26, 40-43` | `finance.view` / `finance.manage` | `finance.mobile_money.view` / `finance.deposit.mobile_money.create` + `finance.withdrawal.mobile_money.create` |
| `GET /api/mobile-money/transactions/[id]` | `…/[id]/route.js:10-11` | `finance.view` | `finance.mobile_money.view` |
| `GET/POST /api/payment-collections` | `payment-collections/route.js:22-23, 54-55` | `payments.view` ✗ / `payments.create` ✗ | `finance.collections.view` / `.create` |
| `GET /api/payment-collections/[id]` | `…/[id]/route.js:9-10` | `payments.view` ✗ | `finance.collections.view` |
| `GET/POST /api/finance/organization-transactions/marzpay` | `…/marzpay/route.js:23, 60` | `finance.view` / `payments.create` ✗ | `finance.org_wallet.view` / `finance.org_wallet.transact` |
| `GET/POST /api/payouts`, `GET/PATCH /api/payouts/[id]` | `payouts/route.js:11-12, 53-54`; `payouts/[id]/route.js:6-7, 33-34` | `staff.view` / `finance.manage` / `staff.edit` (**`staff.edit` is not in the catalog**) | `hr.payroll.payout.view` / `.create` / `.update` |
| `POST /api/marzpay/phone-verification` | `marzpay/phone-verification/route.js:6` | **none** | `members.kyc.phone_verify` |

Admin RBAC endpoints: `roles.manage` everywhere (`admin/roles*`, `admin/permissions*`, `admin/user-permissions`). Staff roles: `staff.update`. Proposed: `org.roles.view`, `org.roles.create`, `org.roles.update`, `org.roles.delete`, `org.roles.permissions.grant`, `org.roles.permissions.revoke`, `org.users.roles.assign`, `org.users.permissions.grant`, `org.users.permissions.deny`.

---

## (d) Current MarzPay integration

### d.1 Configuration (server-only env)
`src/lib/payments/marzpay.js:12-24`: `MARZPAY_API_KEY`, `MARZPAY_API_SECRET`, `MARZPAY_BASE_URL` (default `https://wallet.wearemarz.com/api/v1`, `:3`), `MARZPAY_WEBHOOK_SECRET`, and `MARZPAY_ALLOW_SANDBOX` (`:184`, non-production only). Auth is HTTP Basic `key:secret` (`:63`) with a 25-second timeout. **There is one platform-wide MarzPay merchant account; organizations do not have their own keys.**
Per-organization configuration lives in `sacco_configurations` (`src/lib/payments/settlement-account.js:4-6`): `payments.marzpay.settlement_account_id`, `payments.marzpay.reconciliation_account_id` and `payments.marzpay.collection_fee_rule` (seeded at 300 basis points, `migrations/962_marzpay_collection_provider_fees.sql:7-13`).

### d.2 Client functions (`src/lib/payments/marzpay.js`)
| Function | MarzPay call | Line |
|---|---|---|
| `verifyMarzpayPhone` | `POST /phone-verification/verify` | `:84-110` |
| `collectMarzpayMoney` | `POST /collect-money` (JSON) | `:116-135` |
| `getMarzpayCollection` | `GET /collect-money/{uuid}` | `:137-142` |
| `sendMarzpayMoney` | `POST /send-money` (multipart) | `:144-160` |
| `getMarzpayDisbursement` | `GET /send-money/{uuid}` | `:162-167` |
| `verifyMarzpayWebhook` | parses `t=…,v1=…` | `:169-176` (**mismatch, see §7.2**) |
| `judgeMarzpayCollection` | amount, currency and sandbox verdict | `:178-221` |

### d.3 Storage
* `public.payment_intents` (`migrations/957_marzpay_collections.sql:10-50`, extended by `962`, `964`, `965`/`992`). It holds a unique `(organization_id, idempotency_key)`, `provider_reference` (UUID sent as `reference`), a unique `provider_uuid`, direction `collection|disbursement`, a status machine `created→processing→settled|failed|expired|review`, `provider_fee_minor`, `ledger_status`, `reconciliation_status`, and `fee_calculation JSONB` (**never written; §f**). It is FORCE RLS by organization (`:52-56`). The webhook looks intents up through the SECURITY DEFINER `lookup_marzpay_intent` (`957…:76-89`).
* On settlement: a `transactions` row plus `ledger_entries` (double entry against the settlement account and the member account) plus `ledger` (account cash movement) (`src/lib/payment-collection-service.js:279-345`). Disbursement posting: `src/lib/payments/marzpay-disbursement-ledger.js:9-205`, with variance adjustment at `:208-317`.

### d.4 Flows
* **Member deposit (collection):** UI `TransactionModeDialog` / `/app/payments` → `POST /api/mobile-money/transactions` or `/api/payment-collections` (Idempotency-Key header required, `payment-collection-service.js:30`) → reserve the intent (`:111-126`) → `collectMarzpayMoney` → poll `GET …/[id]` or webhook → `syncMobileMoneyCollection` (`:172-360`): re-fetch from the provider by `provider_uuid` → `judgeMarzpayCollection(…, { allowLowerAmount: true, acceptCompletedAmountMismatch: true })` (`:196-199`) → post the ledger.
* **Member withdrawal (disbursement):** `createMobileMoneyDisbursement` (`src/lib/payment-disbursement-service.js:28`) → `sendMarzpayMoney` → `syncMobileMoneyDisbursement` (`:431`) → `postCompletedDisbursementLedger`.
* **Organization wallet in/out:** `createOrganizationMobileMoneyDisbursement` (`:233`) and `/api/finance/organization-transactions/marzpay`.
* **Webhook:** `POST /api/webhooks/marzpay` (`src/app/api/webhooks/marzpay/route.js:9-31`) → `lookup_marzpay_intent(reference)` → `syncMobileMoneyIntent` (`payment-collection-service.js:365-374`), which dispatches by direction.

### d.5 Balances
* Internal balances are derived from the `ledger` table (`v_account_balances`, `migrations/200_new_architecture.sql`; `src/lib/account-ledger.js:1-14` signed deltas). Member balances come from `ledger_entries` on `member_accounts`.
* **The real MarzPay wallet balance (`GET /balance`) is never fetched anywhere.** There is no stored provider-balance snapshot and no wallet↔ledger reconciliation job. The platform dashboard (`src/app/api/platform/dashboard/route.js:42-61`) sums internal ledgers and intents only.

### d.6 Organization-facing MarzPay code that must stay (per the user, 2026-12-19)
`src/lib/payments/marzpay.js`, `src/lib/payment-collection-service.js`, `src/lib/payment-disbursement-service.js`, `src/lib/payments/marzpay-disbursement-ledger.js`, `src/lib/payments/settlement-account.js`, `src/lib/use-marzpay-phone-verification.js`, `/api/mobile-money/*`, `/api/payment-collections/*`, `/api/finance/organization-transactions/marzpay`, `/api/marzpay/phone-verification`, `/api/webhooks/marzpay`, `TransactionModeDialog`, `/app/payments`, `/app/finance/organization-transactions`. **Do not remove or move these.** Phase 5 only *adds* platform-console code under `/app/platform` and `/api/platform`.

---

## (e) MarzPay API capabilities (official docs only)

Source: **MarzPay Merchant API OpenAPI 3.0.3** spec at `https://wallet.wearemarz.com/documentation/downloads/openapi.yaml`, linked from `https://wallet.wearemarz.com/documentation/integration-tools/openapi`. The webhook page is `/documentation/platform/webhooks`, the sandbox page `/documentation/start-here/sandbox-mode`, and pricing `/documentation/start-here/public-pricing`. All paths below were checked against the spec file. Base URL `https://wallet.wearemarz.com/api/v1`. Auth: HTTP Basic `base64(api_key:api_secret)`.

| Area | Endpoints | Used by Xhaira today |
|---|---|---|
| Balance | `GET /balance` (main / available / total, card wallet, status, limits, period summaries; IP whitelist), `GET /balance/history` (page, per_page, operation credit/debit, start/end date) | ✗ |
| Collections | `POST /collect-money`, `GET /collect-money/services`, `GET /collect-money/{uuid}` | POST + GET uuid |
| Disbursements | `POST /send-money` (IP whitelist plus disbursement permission), `GET /send-money/services`, `GET /send-money/{uuid}` | POST + GET uuid |
| Transactions | `GET /transactions` (page, per_page, type collection/withdrawal/charge/refund, status, provider mtn/airtel, dates, reference, country_code), `GET /transactions/{uuid}` | ✗ |
| Bank transfer | `POST /bank-transfer`, `POST /bank-transfer/validate`, `GET /bank-transfer/banks`, `GET /bank-transfer/services`, `GET /bank-transfer/{reference}` | ✗ |
| Bill payment | `POST/GET /bill-payment`, `POST /bill-payment/verify`, `GET /bill-payment/services`, `/nwsc/areas`, `/dstv/bouquet-codes`, `/gotv/bouquet-codes`, `GET /bill-payment/{reference}` | ✗ (out of scope) |
| Airtime/data | `POST/GET /airtime-data`, `/catalog`, `/detect-network`, `/provider-balances`, `/{reference}` | ✗ (out of scope) |
| Phone verification | `POST /phone-verification/verify`, `GET /phone-verification/service-info`, `GET /phone-verification/subscription-status` | verify only |
| Services | `GET /services`, `GET /services/{uuid}` | ✗ |
| Account | `GET /account`, `PUT /account` | ✗ |
| Webhooks | `GET/POST /webhooks`, `GET/PUT/DELETE /webhooks/{uuid}` (body: name, url, event_type, environment test/production, is_active) | ✗ |

**Webhooks (docs page):** events `collection.completed|failed|cancelled`, `disbursement.completed|failed|cancelled`, `bill_payment.*`, sent for final statuses only. Delivery is at-least-once with retries, so dedupe on `transaction.reference`. Signing is **optional** (dashboard "Sign outgoing webhooks"). Headers are `X-MarzPay-Signature: v1=<hex>` and a **separate** `X-MarzPay-Timestamp`. The HMAC-SHA256 is computed over `"{timestamp}.{rawBody}"`. The spec itself defines no signature header.
**Status values:** pending, processing, completed, failed, cancelled, sandbox.
**Sandbox:** same base URL. Mode follows the business settings. Responses return status `sandbox` and `SANDBOX_` references.
**Fees:** there is no fee endpoint. Each response carries a `charge`, and `net_amount = amount − charge` on collections. Public pricing (Uganda): mobile-money collection **3%**, card collection **5%**. Withdrawals are **flat tiers**: UGX 500–50,000 → 1,000; 50,001–300,000 → 1,500; 300,001–750,000 → 2,800; 750,001–5,000,000 → 5,000. Bank transfer: 2,500–250,000 → 5,000; 250,001–1,000,000 → 7,500; 1,000,001–5,000,000 → 10,000; above 5,000,000 → 15,000. Custom business rates may differ. ⚠ The docs' own examples show 3.5% (175 on 5,000), which conflicts with the 3% list price. Treat the per-transaction `charge` as authoritative.
**Not documented:** a numeric webhook retry count, per-market rates outside Uganda (see `https://wallet.wearemarz.com/pricing`), and any IP whitelist API (dashboard only).

---

## (f) Current fee logic and ledger/transaction tables

| Item | Where | Status |
|---|---|---|
| Layered calculator `calculateTransactionFees` | `src/lib/payments/transaction-fees.js:38-84` | Order **sacco (org) → xhenvolt (platform) → marzpay**. Percentage only (basis points) with min/max caps (`:10-30`). Integer minor units, half-up rounding. Deposit: fees added on top. Withdrawal: fees added to the member debit. |
| Tests | `test/transaction-fees.test.js`, `test/marzpay-amount-settlement.test.js`, `test/marzpay-disbursement-ledger.test.js` | exist (not run: no Node on this machine) |
| Used by | **only** `src/app/app/platform/(console)/fees/page.js:4, 47` (preview) | ✗ not in money flows |
| Config table `transaction_fee_configurations` | `migrations/965_transaction_fee_engine.sql:6-41`, duplicated in `981_platform_fee_schedule_access.sql:5-44` | Versioned and effective-dated. Scope platform or organization. Component `sacco|xhenvolt|marzpay`, type `deposit|withdrawal`, `basis_points`, `minimum_fee_minor`, `maximum_fee_minor`. **No tiers or flat amounts.** Only `xhaira_platform_runtime` can read it (`981…:40-42`), so **organizations cannot read their own fee rows.** |
| Platform fee editor | `POST /api/platform/fees` `src/app/api/platform/fees/route.js:29-100` | Accepts only `xhenvolt|marzpay` components (`:42`). Organization (`sacco`) fees have **no editor**. |
| Real collection fee | `getMarzpayCollectionFeeBasisPoints` `src/lib/payments/settlement-account.js:72-87` (per-organization `sacco_configurations`, 300 bp) | Used only for amount judgement. The live collection path passes `acceptCompletedAmountMismatch: true` (`payment-collection-service.js:196-199`), which **records `providerAmount − expected` as the fee** instead of computing it. |
| `payment_intents.fee_calculation` | added by `965`/`992` | **Never written by any code.** The platform dashboard reads `fee_calculation->>'xhenvoltRevenueMinor'` (`src/app/api/platform/dashboard/route.js:51`), so **platform fee revenue always shows 0.** |
| `transactions.principal_minor`, `transaction_charges_minor` | `migrations/980_transaction_party_and_fee_summary.sql:3-8` | Written on collection settlement (`payment-collection-service.js:279-297`). Shown on receipts (`src/app/api/receipts/[receiptNumber]/route.js:130, 179`). |
| Cash deposits and withdrawals (`/api/savings`) | `src/app/api/savings/route.js` | **No fees at all.** |
| Ledger tables | `transactions`, `ledger_entries` (double entry), `ledger` (cash movement per account), `accounts`, `member_accounts`, `v_account_balances` | Fee revenue currently has **no dedicated income accounts** for organization fees vs platform fees. |

---

## 7. Other findings (outside the four problems; for follow-up)

1. **`POST /api/marzpay/phone-verification` requires no authentication** (`src/app/api/marzpay/phone-verification/route.js:6-21`), and `middleware.ts:66-68` passes all `/api/*`. Anyone on the internet can run paid MarzPay KYC name lookups on any Uganda number and get back the registered full name. All four callers are tenant pages, so adding `requirePermission` breaks nothing. **High.**
2. **The webhook signature format does not match MarzPay's docs.** The code expects `t=<ts>,v1=<hex>` inside `X-MarzPay-Signature` (`marzpay.js:169-176`), but the docs send `v1=<hex>` plus a separate `X-MarzPay-Timestamp`. With `MARZPAY_WEBHOOK_SECRET` set, every genuine signed webhook would be rejected (401), and settlement would fall back to polling. A request with **no** signature header returns `'unsigned'` and is **accepted even when a secret is configured** (`src/app/api/webhooks/marzpay/route.js:13-16`). **High.**
3. **A webhook-supplied `uuid` can be bound to an intent without proving it belongs to that intent.** `syncMobileMoneyCollection` writes the hint into `provider_uuid` (`payment-collection-service.js:174-178`). It then judges the provider transaction **without checking that its `reference` equals the intent's `provider_reference`**, and with `acceptCompletedAmountMismatch: true`. Combined with finding 2, an attacker who knows an intent's reference UUID and any unbound completed collection UUID could settle the wrong intent. The unique `provider_uuid` index limits reuse. **Plausible. Confirm in Phase 5, and fix by asserting the reference matches.**
4. The client route guard and the API disagree. The guard allows any permission in the module (`RoutePermissionGuard.js:60`) while the API needs an exact match, so users see pages that then return 403.
5. `staff.edit` (`src/app/api/payouts/[id]/route.js:34`) is not in the catalog, so payout updates are superadmin-only.
6. The permission cache is per-process, so revocations take up to 5 minutes to reach other instances.
7. The duplicate `transaction_fee_configurations` DDL in 965 and 981 is harmless (`IF NOT EXISTS`) but confusing.

---

# Proposed design (for approval — nothing implemented)

## Phase 2: granular RBAC with scopes

**Key format:** `module.resource.action`, e.g. `members.photo.capture`. The **scope is not part of the key.** Each grant carries a scope: `own` < `branch` (branch or department) < `organization`. `platform` keys live in a separate namespace (`platform.*`), are flagged `is_platform = true`, and are **never assignable through organization APIs**. They are enforced in the catalog, in the API (`can()` refuses them for organization actors), and in the DB with a CHECK or trigger on `role_permissions` and `user_permission_overrides`. The platform console keeps its own `platform_admins` model (`src/lib/platform/guard.js`). Platform keys are only reachable there.

**Schema (migrations 1004+; the user runs them):**
* `permissions` + columns: `key TEXT UNIQUE` (= module.resource.action), `resource`, `is_platform BOOL`, `is_sensitive BOOL`, `allowed_scopes TEXT[]`, `deprecated_by TEXT`.
* `role_permissions` + `scope TEXT NOT NULL DEFAULT 'organization'`. Keep `UNIQUE(role_id, permission_id)`.
* `roles` + `version INT NOT NULL DEFAULT 1` (optimistic lock) and `is_superadmin BOOL` (role flag replaces name checks).
* new `user_permission_overrides(organization_id, user_id, permission_id, effect 'grant'|'deny', scope, reason, granted_by, expires_at NULL, UNIQUE(org, user, permission))`, FORCE RLS.
* `users` + `permissions_version INT` (optimistic lock for user overrides and role assignment).
* `rbac_audit_logs.details` always carries `{added:[keys], removed:[keys], before_count, after_count, base_version}`.

**Resolution (one server function):** `can(user, key, context)` in `src/lib/authz/can.js`:
1. Unauthenticated or suspended → false. A platform key from an organization actor → false.
2. An explicit **deny** override for the key → false.
3. An explicit **grant** override → true if its scope covers `context`.
4. Role grants (union over active roles) → true if any grant's scope covers `context`.
5. A role with `is_superadmin` → true for every **organization** key, and never for platform keys.

`context` = `{ organizationId, ownerUserId?, branchId?/departmentId?, record? }`. Scope check: `organization` ⊇ `branch` (record.branch == user.branch) ⊇ `own` (record.owner == user). The effective-permission loader returns `Map<key, {scope, source: 'role:<id>'|'direct'|'denied'}>`. The existing cache stays: per-key Map, never cache empty sets, plus a `permissions_version` bump for cross-instance invalidation (cache key includes the organization's `rbac_version`, read cheaply per request).

**UI:** `useCan(key, context?)` in `PermissionProvider`, fed by `/api/auth/me` returning `{ key: scope }` (not `'*'`). `RoutePermissionGuard` switches to **exact** keys (drop the module-level allow). `canAccess` from `rbac.js` and the legacy matrix in `permissions.js` are removed after callers migrate.

**Superadmin as a role:** every `role === 'superadmin'` and `is_superadmin` branch in §a.5 is replaced by `can(…)`. `users.role = 'superadmin'` becomes data that maps to the organization's `is_superadmin` role. The "only superadmin can assign admin" rule becomes `org.roles.assign_privileged` plus the existing authority-level rule.

**Custom organization roles:** already supported (`POST /api/admin/roles`). Add cloning from a template and allow editing of `admin`/`staff`/`viewer` organization copies (today `is_system` blocks it). Templates stay read-only.

**Audit:** every grant, revoke, deny and role-assignment change, plus every use of an `is_sensitive` permission (purge, document download, account mutation, force-post, money movement), writes `rbac_audit_logs` / `audit_logs` with actor, target, keys and diff.

**No-access-change migration:** 
1. Insert the new granular keys.
2. A **mapping table** `permission_migration_map(old_key, new_key, scope)`, e.g. `members.view → members.member.view, members.profile.view, members.photo.view, members.accounts.view, members.audit.view`, and `members.update → members.profile.update, members.photo.upload, members.photo.capture`.
3. For each existing `role_permissions` row, insert the mapped new keys at `organization` scope.
4. Old keys stay **readable aliases** until all code is migrated. `can()` accepts both during the transition.

**Missing-key decision needed:** code checks `members.manage`, `accounts.manage` and `payments.*`, which nobody holds, so mapping them preserves today's access, which is superadmin-only. Phase 2 must decide which roles get `members.photo.*` etc. **I propose not to widen access automatically.** Instead, ship a report: "keys previously unreachable: …; suggested roles: …".

A script `scripts/xhaira-access-report.mjs` produces a **before/after access report per role**: for every role, the set of (endpoint, page, button) it could reach before and after. The diff must be empty except for keys the user explicitly approves.

## Phase 3: fix the overwrite bug

* **APIs:**
  * `POST /api/admin/roles/{id}/permissions:grant` `{keys[], scope}` and `:revoke` `{keys[]}`: additive and idempotent (`ON CONFLICT DO NOTHING` / targeted DELETE).
  * Same for users: `/api/admin/users/{id}/permissions:grant|deny|clear` and `/api/admin/staff/{id}/roles:add|remove`.
* **Full-checklist save** (kept for the editor): `PUT /api/admin/roles/{id}/permissions` `{ base_version, desired: [{key, scope}] }`. In one transaction: `SELECT … FOR UPDATE` on the role; if `version ≠ base_version` → **409** with the current set. Otherwise compute the diff server-side (`toAdd = desired − current`, `toRemove = current − desired`), apply only the diff, `version = version + 1`, and audit `{added, removed}`. **An empty `desired` with a non-empty current set requires an explicit `confirm_remove_all: true`.**
* `PUT /api/admin/roles/{id}` (metadata) **stops accepting `permission_ids`**. The staff edit form only calls role endpoints when roles actually changed, and uses add/remove.
* **Constraints:** keep `UNIQUE(role_id, permission_id)`, add `UNIQUE(org, user, permission)` on overrides, and add `CHECK(scope IN …)`.
* **UI rebuild of `/app/admin/roles`:** permissions grouped by module, search, select-all per module, scope selector per key. Badges show **inherited (from role X)** vs **direct** vs **denied**. Editing is disabled until the role's set has loaded successfully; a load error shows an error with a retry and blocks saving. Save shows a confirmation — "Adding 3, removing 1: [list]" — built from the client diff, and the server's diff is shown after save. On a 409 the editor reloads and replays the user's pending changes onto the new base.
* **Cache invalidation:** after commit, bump the organization's `rbac_version` and call `invalidateAllPermissionCaches()`. Other instances see the version change on their next request.
* **Tests** (`test/rbac-*.test.js`, written now and run where Node exists):
  * 50 + grant 1 = 51
  * 50 − revoke 1 = 49
  * Full save with a stale `base_version` → 409 and unchanged
  * Two concurrent grants of different keys → both present
  * Concurrent full saves → one 409, no loss
  * A failed GET in the UI leaves Save disabled
  * Deny overrides a role grant
  * An organization actor granting `platform.*` → 403
  * Scope checks for own, branch and organization

## Phase 4: permission catalog and documentation

* Migration `100X_xhaira_permission_catalog.sql`: one idempotent `INSERT … ON CONFLICT (key) DO UPDATE SET description, resource, is_sensitive, allowed_scopes`. It covers every module in §c and §a.5: members, finance, loans, accounts, staff, org (roles, users, settings, approvals, structure), reports, community, payroll and documents. Each key gets a description and a sensitivity flag.
* `PERMISSIONS.md` (Xhaira-scoped). It is generated from the catalog by a script so it cannot drift. For every key it lists the endpoints, pages and buttons it guards, the allowed scopes, and whether it is sensitive. It also has a role-template matrix.
* A CI test fails if any `requirePermission` / `can()` / `useCan()` call uses a key that is not in the catalog. **This would have caught `members.manage`.**

## Phase 5: platform MarzPay panel (developer console only)

Everything is under **`/app/platform/(console)/marzpay/*`** and **`/api/platform/marzpay/*`**, guarded by `requirePlatformAdmin`, with `write` for every mutating call. **No organization-facing code changes** (see d.6). MarzPay keys stay in server env and are never sent to the browser.

| Tab | MarzPay endpoints | Notes |
|---|---|---|
| Overview | `GET /balance`, `GET /account` | Live wallet: main, available and total balance, limits, status. Store a `platform_marzpay_balance_snapshots` row on each fetch. |
| Balance history | `GET /balance/history` | Paginated credit/debit |
| Transactions | `GET /transactions`, `GET /transactions/{uuid}` | Filters: type, status, provider, dates, reference. Each row links to the matching `payment_intents` row. |
| Collections / Payouts | `GET /collect-money/{uuid}`, `GET /send-money/{uuid}`, `GET …/services` | Status lookups and service limits |
| Platform payout (money-moving) | `POST /send-money` | Idempotency-Key required, a **two-step confirm** (preview → confirm with the typed amount), `platform_audit_logs`, `super_admin` only |
| Webhooks | `GET/POST /webhooks`, `GET/PUT/DELETE /webhooks/{uuid}` | Also shows our endpoint health (last received, failures) from a new `marzpay_webhook_events` log table (raw body hash, signature result, dedupe on reference + event) |
| Settings | `PUT /account`, env status (key set or not, never the value), sandbox flag, IP-whitelist reminder | — |
| Reconciliation | `GET /transactions` (date range) vs `payment_intents` + `ledger` | Matches on `reference` / `provider_uuid`. Reports provider-only, Xhaira-only, amount or fee mismatch, and status mismatch. Also MarzPay `GET /balance` vs the Σ settlement-account ledger across organizations, plus the variance. Mismatches create review items; nothing is posted automatically. |

**Fixes bundled in Phase 5** (these touch shared code, so they are flagged for approval):
* Webhook signature: header plus `X-MarzPay-Timestamp` per the docs. Reject unsigned requests when a secret is set.
* Require `reference === provider_reference` on sync (finding 7.3).
* Authenticate phone verification (finding 7.1).

## Phase 6: layered fees — outline only (spec text missing)

What is known so far:
* Layers in order: **MarzPay fee → organization fee → platform fee**.
* Each layer is `percentage` or `flat_tiered`, set separately for `deposit` and `withdrawal`, with optional min/max caps.
* Tier validation: no overlaps, no gaps, a defined behaviour above the top tier (`use_top_tier | reject | percentage_fallback`).
* The current calculator and table are the starting point. They need a re-ordered pipeline, a `fee_type` with a tier table `transaction_fee_tiers(config_id, min_minor, max_minor NULL, flat_minor, basis_points)`, organization-editable organization fees with org RLS read access, a MarzPay layer that defaults to the documented pricing (3% collection; flat withdrawal tiers) but is reconciled against the provider's `charge`, writes to `payment_intents.fee_calculation` plus dedicated fee-income ledger accounts, and fees on cash `/api/savings` flows if the spec says so.

**Blocked:** the spec was cut off at *"Calculation (worked example for a deposit; make this a unit…"*. Fee calculation, rounding, who bears each layer, and the worked example will be designed once that text arrives.

---

## Open questions for the user

1. **Base branch** for Phases 2–6: build on `xhaira-session-reliability` (recommended: it carries the tenant-context, permission-cache and auth fixes these phases depend on) or on `main`?
2. **The rest of the Phase 6 spec** (and anything after it).
3. Which roles should receive the newly reachable member keys (photo capture and upload, profile edit, documents, open account)? Today only superadmin can do these, because `members.manage` does not exist.
4. Should the Phase 5 security fixes (webhook signature, reference check, phone-verification auth) ship **before** Phase 2 as a small separate change? They touch organization-facing MarzPay code, so they need your OK.
