/**
 * Xhaira permission keys that code checks with can() / useCan().
 *
 * Keys are `module.resource.action`. The database catalog (permissions table,
 * migration 1004) is the source of truth for what can be granted; this file
 * only lists the keys code refers to, and the legacy key each one replaces.
 *
 * LEGACY_ALIASES keeps access unchanged while old grants still exist: a user
 * holding the legacy key passes the check for the new key. This also makes
 * the code safe to deploy before migration 1004 is applied. An alias is only
 * listed where the legacy key really granted that exact capability before.
 * Capabilities that only superadmin had (photo capture, profile edit,
 * documents, account opening, trash) have no alias: the organization
 * superadmin grants them per role in the permissions UI.
 */

export const SCOPES = Object.freeze(['own', 'department', 'organization']);

export const MEMBER_PERMISSIONS = Object.freeze({
  MEMBER_VIEW: 'members.member.view',
  MEMBER_CREATE: 'members.member.create',
  MEMBER_TRASH: 'members.member.trash',
  MEMBER_RESTORE: 'members.member.restore',
  MEMBER_PURGE: 'members.member.purge',
  TRASH_VIEW: 'members.trash.view',
  PROFILE_VIEW: 'members.profile.view',
  PROFILE_UPDATE: 'members.profile.update',
  KYC_UPDATE: 'members.kyc.update',
  KYC_PHONE_VERIFY: 'members.kyc.phone_verify',
  PHOTO_VIEW: 'members.photo.view',
  PHOTO_CAPTURE: 'members.photo.capture',
  PHOTO_UPLOAD: 'members.photo.upload',
  PHOTO_DELETE: 'members.photo.delete',
  ACCOUNTS_VIEW: 'members.accounts.view',
  ACCOUNTS_OPEN: 'members.accounts.open',
  ACCOUNTS_STATEMENT_VIEW: 'members.accounts.statement.view',
  DOCUMENTS_VIEW: 'members.documents.view',
  DOCUMENTS_UPLOAD: 'members.documents.upload',
  DOCUMENTS_DOWNLOAD: 'members.documents.download',
  AUDIT_VIEW: 'members.audit.view',
  SETTINGS_FIELDS_VIEW: 'members.settings.fields.view',
  SETTINGS_FIELDS_MANAGE: 'members.settings.fields.manage',
  SETTINGS_DOCUMENTS_VIEW: 'members.settings.documents.view',
  SETTINGS_DOCUMENTS_MANAGE: 'members.settings.documents.manage',
});

/** new key -> legacy keys that already granted exactly this capability. */
export const LEGACY_ALIASES = Object.freeze({
  'members.member.view': ['members.view'],
  'members.member.create': ['members.create'],
  'members.profile.view': ['members.view'],
  'members.photo.view': ['members.view', 'loans.view', 'accounts.view'],
  'members.accounts.view': ['members.view'],
  'members.accounts.statement.view': ['members.view'],
  'members.audit.view': ['members.view'],
  'members.settings.fields.view': ['members.view'],
  'members.settings.documents.view': ['members.view'],
});

/** Keys that are only ever granted in the platform console, never by an organization. */
export function isPlatformKey(key) {
  return typeof key === 'string' && key.startsWith('platform.');
}
