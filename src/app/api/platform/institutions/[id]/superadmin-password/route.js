/**
 * An organization's superadmin has nobody above them to reset a forgotten
 * password, so a platform super admin does it here. The organization sees the
 * reset and its reason in its own audit log.
 *
 * GET  → the organization's superadmins
 * POST { user_id, reason, confirmed: true } → one-time temporary password
 */
import { NextResponse } from 'next/server';
import { queryPlatform } from '@/lib/db.js';
import { platformAudit } from '@/lib/platform/auth.js';
import { requirePlatformAdmin } from '@/lib/platform/guard.js';
import { resetUserPassword } from '@/lib/password-reset.js';

export const runtime = 'nodejs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

const listSuperadmins = async (organizationId) => (await queryPlatform(
  `SELECT id, name, email, status FROM public.users
    WHERE organization_id = $1 AND role = 'superadmin' ORDER BY created_at`, [organizationId]
)).rows;

export async function GET(request, { params }) {
  const auth = await requirePlatformAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  if (!UUID.test(id)) return reply({ success: false, error: 'Invalid institution id' }, 400);
  try {
    return reply({ success: true, data: await listSuperadmins(id) });
  } catch (error) {
    console.error('[Platform password reset] Read failed:', error.message);
    return reply({ success: false, error: 'Could not load the superadmins' }, 500);
  }
}

export async function POST(request, { params }) {
  const auth = await requirePlatformAdmin(request, { write: true });
  if (auth.response) return auth.response;
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const userId = body?.user_id;
  const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
  if (!UUID.test(id) || typeof userId !== 'string' || !UUID.test(userId)) return reply({ success: false, error: 'Choose a superadmin' }, 400);
  if (reason.length < 5) return reply({ success: false, error: 'Enter the reason. The organization can see it.' }, 400);
  if (body.confirmed !== true) return reply({ success: false, error: 'Confirm that you checked who asked for this' }, 400);
  try {
    const target = (await listSuperadmins(id)).find((user) => user.id === userId);
    if (!target) return reply({ success: false, error: 'Superadmin not found in this institution' }, 404);

    // Written first: a reset must never happen without a platform record.
    await platformAudit(auth.user.id, 'superadmin_password_reset', 'institution', id, { user_id: userId, email: target.email, reason }, request);
    const temporaryPassword = await resetUserPassword({
      organizationId: id, userId, onlySuperadmin: true,
      details: { reset_by: `Xhaira platform (${auth.user.name || 'administrator'})`, reason },
    });
    if (!temporaryPassword) return reply({ success: false, error: 'Superadmin not found in this institution' }, 404);
    return reply({ success: true, data: { temporaryPassword } });
  } catch (error) {
    console.error('[Platform password reset] Failed:', error.message);
    return reply({ success: false, error: 'The password could not be reset. Please try again.' }, 500);
  }
}
