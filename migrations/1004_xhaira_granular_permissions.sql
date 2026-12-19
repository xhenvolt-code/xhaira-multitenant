-- 1004: Granular Xhaira permissions (Phase 2 of AUDIT_REPORT.md).
--
-- What this adds
--   * permissions: resource, is_platform, is_sensitive, allowed_scopes,
--     replaces (the legacy key a new key splits off from).
--     New keys use action = '<resource>.<action>' so the existing
--     module || '.' || action key format gives 'members.photo.capture'.
--   * role_permissions.scope: own | department | organization.
--   * roles.version (optimistic locking for Phase 3) and roles.is_superadmin
--     (superadmin becomes a role flag instead of a name check in code).
--   * user_permission_overrides: per-user grant or deny. Deny beats grant,
--     and grant beats role grants.
--   * xhaira_rbac_versions: one counter per organization, bumped on every
--     RBAC change so every server instance can drop stale permission caches.
--   * Guards: platform keys (is_platform) can never be granted inside an
--     organization, and a grant's scope must be one the key allows.
--   * The Xhaira member permission keys.
--
-- Access change: NONE. New keys are granted only where a role already holds
-- the legacy key whose check they replace (e.g. members.view ->
-- members.member.view). Capabilities that only superadmin had before
-- (photo, profile edit, documents, account opening, trash) start ungranted:
-- the organization superadmin grants them per role in the permissions UI.
--
-- Run before deploying the code that uses these keys. Safe to re-run.

BEGIN;

-- ── Catalog columns ─────────────────────────────────────────────────────────
ALTER TABLE public.permissions
  ADD COLUMN IF NOT EXISTS resource VARCHAR(100),
  ADD COLUMN IF NOT EXISTS is_platform BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS allowed_scopes TEXT[] NOT NULL DEFAULT ARRAY['own', 'department', 'organization'],
  ADD COLUMN IF NOT EXISTS replaces VARCHAR(201);

-- ── Grant scope ─────────────────────────────────────────────────────────────
ALTER TABLE public.role_permissions
  ADD COLUMN IF NOT EXISTS scope VARCHAR(16) NOT NULL DEFAULT 'organization';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_permissions_scope_check') THEN
    ALTER TABLE public.role_permissions
      ADD CONSTRAINT role_permissions_scope_check CHECK (scope IN ('own', 'department', 'organization'));
  END IF;
END $$;

-- ── Role flags ──────────────────────────────────────────────────────────────
ALTER TABLE public.roles
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_superadmin BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE public.roles
   SET is_superadmin = TRUE
 WHERE organization_id IS NOT NULL
   AND LOWER(name) = 'superadmin'
   AND is_superadmin = FALSE;

-- ── Per-user overrides ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.user_permission_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES public.permissions(id) ON DELETE CASCADE,
  effect VARCHAR(8) NOT NULL CHECK (effect IN ('grant', 'deny')),
  scope VARCHAR(16) NOT NULL DEFAULT 'organization' CHECK (scope IN ('own', 'department', 'organization')),
  reason VARCHAR(500),
  granted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_permission_overrides_unique UNIQUE (organization_id, user_id, permission_id)
);
CREATE INDEX IF NOT EXISTS idx_user_permission_overrides_user
  ON public.user_permission_overrides (organization_id, user_id);

ALTER TABLE public.user_permission_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_permission_overrides FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS organization_isolation ON public.user_permission_overrides;
CREATE POLICY organization_isolation ON public.user_permission_overrides
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_permission_overrides TO xhaira_runtime;

-- ── RBAC version counter (cross-instance cache invalidation) ────────────────
CREATE TABLE IF NOT EXISTS public.xhaira_rbac_versions (
  organization_id UUID PRIMARY KEY DEFAULT public.current_organization_id()
    REFERENCES public.organizations(id) ON DELETE CASCADE,
  version BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.xhaira_rbac_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.xhaira_rbac_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS organization_isolation ON public.xhaira_rbac_versions;
CREATE POLICY organization_isolation ON public.xhaira_rbac_versions
  USING (organization_id = public.current_organization_id())
  WITH CHECK (organization_id = public.current_organization_id());
GRANT SELECT, INSERT, UPDATE ON public.xhaira_rbac_versions TO xhaira_runtime;

INSERT INTO public.xhaira_rbac_versions (organization_id)
SELECT id FROM public.organizations
ON CONFLICT (organization_id) DO NOTHING;

-- Any change to a role's grants, a staff member's roles or a user override
-- bumps the organization's counter inside the same transaction.
CREATE OR REPLACE FUNCTION public.xhaira_bump_rbac_version()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  org UUID := COALESCE(NEW.organization_id, OLD.organization_id);
BEGIN
  IF org IS NOT NULL THEN
    INSERT INTO public.xhaira_rbac_versions (organization_id, version, updated_at)
    VALUES (org, 2, NOW())
    ON CONFLICT (organization_id)
    DO UPDATE SET version = public.xhaira_rbac_versions.version + 1, updated_at = NOW();
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS role_permissions_bump_rbac_version ON public.role_permissions;
CREATE TRIGGER role_permissions_bump_rbac_version
  AFTER INSERT OR UPDATE OR DELETE ON public.role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.xhaira_bump_rbac_version();
DROP TRIGGER IF EXISTS staff_roles_bump_rbac_version ON public.staff_roles;
CREATE TRIGGER staff_roles_bump_rbac_version
  AFTER INSERT OR UPDATE OR DELETE ON public.staff_roles
  FOR EACH ROW EXECUTE FUNCTION public.xhaira_bump_rbac_version();
DROP TRIGGER IF EXISTS user_permission_overrides_bump_rbac_version ON public.user_permission_overrides;
CREATE TRIGGER user_permission_overrides_bump_rbac_version
  AFTER INSERT OR UPDATE OR DELETE ON public.user_permission_overrides
  FOR EACH ROW EXECUTE FUNCTION public.xhaira_bump_rbac_version();
DROP TRIGGER IF EXISTS roles_bump_rbac_version ON public.roles;
CREATE TRIGGER roles_bump_rbac_version
  AFTER UPDATE OF is_active, is_superadmin, data_scope OR DELETE ON public.roles
  FOR EACH ROW EXECUTE FUNCTION public.xhaira_bump_rbac_version();

-- ── Guards: no platform keys inside organizations; scope must be allowed ────
-- SECURITY DEFINER so it can read the catalog flags regardless of caller role.
CREATE OR REPLACE FUNCTION public.xhaira_guard_permission_grant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  perm RECORD;
BEGIN
  SELECT is_platform, allowed_scopes, module || '.' || action AS key
    INTO perm
    FROM public.permissions
   WHERE id = NEW.permission_id;
  IF perm.is_platform THEN
    RAISE EXCEPTION 'Platform permission % cannot be granted inside an organization', perm.key
      USING ERRCODE = '42501';
  END IF;
  IF NOT (NEW.scope = ANY (perm.allowed_scopes)) THEN
    RAISE EXCEPTION 'Scope % is not allowed for permission %', NEW.scope, perm.key
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.xhaira_guard_permission_grant() FROM PUBLIC;

DROP TRIGGER IF EXISTS role_permissions_guard ON public.role_permissions;
CREATE TRIGGER role_permissions_guard
  BEFORE INSERT OR UPDATE OF permission_id, scope ON public.role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.xhaira_guard_permission_grant();
DROP TRIGGER IF EXISTS user_permission_overrides_guard ON public.user_permission_overrides;
CREATE TRIGGER user_permission_overrides_guard
  BEFORE INSERT OR UPDATE OF permission_id, scope ON public.user_permission_overrides
  FOR EACH ROW EXECUTE FUNCTION public.xhaira_guard_permission_grant();

-- ── Member permission keys ──────────────────────────────────────────────────
-- Keep in step with src/lib/authz/catalog.js (the code-side copy used for
-- legacy aliases before this migration is applied).
INSERT INTO public.permissions
  (module, action, resource, description, name, is_sensitive, allowed_scopes, replaces)
SELECT 'members', seed.action, split_part(seed.action, '.', 1), seed.description,
       'members_' || replace(seed.action, '.', '_'), seed.sensitive,
       ARRAY['own', 'department', 'organization'], seed.replaces
  FROM (VALUES
    ('member.view',              'View the member directory and member records',            FALSE, 'members.view'),
    ('member.create',            'Register new members',                                    FALSE, 'members.create'),
    ('member.trash',             'Move members to trash',                                   FALSE, NULL),
    ('member.restore',           'Restore members from trash',                              FALSE, NULL),
    ('member.purge',             'Permanently delete trashed members',                      TRUE,  NULL),
    ('trash.view',               'View trashed members',                                    FALSE, NULL),
    ('profile.view',             'View member profile details',                             FALSE, 'members.view'),
    ('profile.update',           'Edit member profile details',                             FALSE, NULL),
    ('kyc.update',               'Edit member identity (KYC) fields',                       TRUE,  NULL),
    ('kyc.phone_verify',         'Verify a member phone number with MarzPay',               FALSE, NULL),
    ('photo.view',               'View member photos',                                      FALSE, 'members.view'),
    ('photo.capture',            'Take a member photo with the device camera',              FALSE, NULL),
    ('photo.upload',             'Upload a member photo from a file',                       FALSE, NULL),
    ('photo.delete',             'Remove a member photo',                                   FALSE, NULL),
    ('accounts.view',            'View a member''s accounts and balances',                  FALSE, 'members.view'),
    ('accounts.open',            'Open a new account for a member',                         FALSE, NULL),
    ('accounts.statement.view',  'View member account statements and ledger',               FALSE, 'members.view'),
    ('documents.view',           'View the list of private member documents',               FALSE, NULL),
    ('documents.upload',         'Upload private member documents',                         FALSE, NULL),
    ('documents.download',       'Download private member documents',                       TRUE,  NULL),
    ('audit.view',               'View a member''s audit trail',                            FALSE, 'members.view'),
    ('settings.fields.view',     'View member profile field settings',                      FALSE, 'members.view'),
    ('settings.fields.manage',   'Change member profile field settings',                    FALSE, NULL),
    ('settings.documents.view',  'View member document settings',                           FALSE, 'members.view'),
    ('settings.documents.manage','Change member document settings',                         FALSE, NULL)
  ) AS seed(action, description, sensitive, replaces)
ON CONFLICT (module, action) DO UPDATE
   SET description = EXCLUDED.description,
       resource = EXCLUDED.resource,
       is_sensitive = EXCLUDED.is_sensitive,
       replaces = EXCLUDED.replaces;

-- ── Keys that replace hardcoded role checks in code ─────────────────────────
-- Before: `role === 'superadmin'` (and sometimes `|| role === 'admin'`) in
-- route code. After: a permission key. The superadmin role passes every
-- organization key, so superadmin-only checks need no grant. Checks that
-- also allowed users.role = 'admin' carry over as a direct grant to exactly
-- those users (see below).
INSERT INTO public.permissions
  (module, action, resource, description, name, is_sensitive, allowed_scopes)
SELECT seed.module, seed.action, split_part(seed.action, '.', 1), seed.description,
       seed.module || '_' || replace(seed.action, '.', '_'), seed.sensitive, ARRAY['organization']
  FROM (VALUES
    ('org',     'diagnostics.view',         'View organization diagnostics (debug endpoint)',            FALSE),
    ('org',     'diagnostics.manage',       'Update architecture issue records',                         FALSE),
    ('org',     'backups.restore.view',     'View backup restore information',                           TRUE),
    ('org',     'backups.delete',           'Delete system backups',                                     TRUE),
    ('org',     'comments.moderate',        'Edit or delete other people''s comments',                   FALSE),
    ('org',     'approvals.override',       'View and decide approvals regardless of authority level',  TRUE),
    ('org',     'docs.manage',              'Create, edit and delete internal documentation',            FALSE),
    ('org',     'structure.manage',         'Change the organization structure',                         FALSE),
    ('org',     'presence.view_all',        'See every user''s online status',                           FALSE),
    ('org',     'system_logs.view',         'View system logs',                                          FALSE),
    ('org',     'system_logs.delete',       'Delete system logs',                                        TRUE),
    ('org',     'sessions.revoke_any',      'Revoke any user''s login session',                          TRUE),
    ('org',     'settings.sacco.manage',    'Change SACCO configuration settings',                       TRUE),
    ('org',     'roles.assign_privileged',  'Assign the admin role to staff and users',                  TRUE),
    ('org',     'issues.manage',            'View and update logged system issues',                      FALSE),
    ('finance', 'accounts.mutate',          'Directly change stored account values',                     TRUE),
    ('finance', 'ledger.manual_entry',      'Post manual ledger entries',                                TRUE),
    ('finance', 'savings.force_withdraw',   'Force a savings withdrawal past product rules',             TRUE),
    ('members', 'group.update',             'Rename organization groups',                                FALSE),
    ('members', 'group.delete',             'Remove organization groups',                                FALSE)
  ) AS seed(module, action, description, sensitive)
ON CONFLICT (module, action) DO UPDATE
   SET description = EXCLUDED.description,
       resource = EXCLUDED.resource,
       is_sensitive = EXCLUDED.is_sensitive,
       allowed_scopes = EXCLUDED.allowed_scopes;

-- Checks that allowed users.role = 'admin' as well as superadmin: give those
-- same users a direct grant, so nobody else gains and they lose nothing.
INSERT INTO public.user_permission_overrides
  (organization_id, user_id, permission_id, effect, scope, reason)
SELECT u.organization_id, u.id, p.id, 'grant', 'organization',
       'Migration 1004: kept access that a users.role = admin check allowed'
  FROM public.users u
  JOIN public.permissions p
    ON (p.module, p.action) IN (
      ('org', 'backups.restore.view'), ('org', 'structure.manage'), ('org', 'presence.view_all'),
      ('org', 'system_logs.view'), ('org', 'issues.manage'), ('finance', 'ledger.manual_entry'),
      ('finance', 'savings.force_withdraw'))
 WHERE LOWER(u.role) = 'admin' AND u.organization_id IS NOT NULL
ON CONFLICT (organization_id, user_id, permission_id) DO NOTHING;

-- ── Carry over existing access only ─────────────────────────────────────────
-- A role that holds a legacy key gets the new keys that replace that exact
-- check, at organization scope. Nothing else is granted.
INSERT INTO public.role_permissions (role_id, permission_id, organization_id, scope)
SELECT rp.role_id, new_perm.id, rp.organization_id, 'organization'
  FROM public.permissions new_perm
  JOIN public.permissions legacy
    ON legacy.module || '.' || legacy.action = new_perm.replaces
  JOIN public.role_permissions rp ON rp.permission_id = legacy.id
 WHERE new_perm.replaces IS NOT NULL
   AND rp.organization_id IS NOT NULL
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Photo viewing was also allowed for loans.view and accounts.view holders.
INSERT INTO public.role_permissions (role_id, permission_id, organization_id, scope)
SELECT rp.role_id, photo.id, rp.organization_id, 'organization'
  FROM public.permissions photo
  JOIN public.permissions legacy
    ON (legacy.module, legacy.action) IN (('loans', 'view'), ('accounts', 'view'))
  JOIN public.role_permissions rp ON rp.permission_id = legacy.id
 WHERE photo.module = 'members' AND photo.action = 'photo.view'
   AND rp.organization_id IS NOT NULL
ON CONFLICT (role_id, permission_id) DO NOTHING;

COMMIT;
