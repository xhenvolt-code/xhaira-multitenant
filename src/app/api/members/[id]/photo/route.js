import { NextResponse } from 'next/server';
import { query } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';
import { deleteCommunityPrivatePhoto, downloadCommunityPrivatePhoto, uploadCommunityPrivatePhoto } from '@/lib/community-private-photos.js';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function getMember(organizationId, id) {
  if (!uuid.test(id)) return null;
  const result = await query(
    `SELECT id, photo_public_id, photo_cloudinary_account, photo_format
       FROM public.members
      WHERE organization_id = $1 AND id = $2 AND trashed_at IS NULL`,
    [organizationId, id]
  );
  return result.rows[0] || null;
}

export async function GET(request, { params }) {
  try {
    let permission = await requirePermission(request, 'members.view');
    if (permission instanceof NextResponse) permission = await requirePermission(request, 'loans.view');
    if (permission instanceof NextResponse) permission = await requirePermission(request, 'accounts.view');
    if (permission instanceof NextResponse) return permission;
    const { id } = await params;
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const member = await getMember(permission.auth.organizationId, id);
      if (!member?.photo_public_id) return NextResponse.json({ success: false, error: 'Photo not found' }, { status: 404, headers });
      const remote = await downloadCommunityPrivatePhoto({ publicId: member.photo_public_id, organizationId: permission.auth.organizationId, accountName: member.photo_cloudinary_account, format: member.photo_format });
      if (!remote.ok) return NextResponse.json({ success: false, error: 'Photo could not be loaded' }, { status: 502, headers });
      return new Response(remote.body, { headers: { ...headers, 'Content-Type': remote.headers.get('content-type') || 'image/jpeg' } });
    });
  } catch (error) {
    console.error('[Member photo] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load member photo' }, { status: 500, headers });
  }
}

export async function POST(request, { params }) {
  let uploaded;
  try {
    const permission = await requirePermission(request, 'members.manage');
    if (permission instanceof NextResponse) return permission;
    const { id } = await params;
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const member = await getMember(permission.auth.organizationId, id);
      if (!member) return NextResponse.json({ success: false, error: 'Member not found' }, { status: 404, headers });
      const file = (await request.formData()).get('file');
      if (!file || typeof file.arrayBuffer !== 'function') return NextResponse.json({ success: false, error: 'Select a photo to upload' }, { status: 400, headers });
      uploaded = await uploadCommunityPrivatePhoto({ file, organizationId: permission.auth.organizationId, folder: `xhaira/${permission.auth.organizationId}/members/${id}` });
      try {
        await query(
          `UPDATE public.members
              SET photo_public_id = $3, photo_cloudinary_account = $4, photo_format = $5,
                  photo_uploaded_at = NOW(), photo_url = NULL, updated_at = NOW()
            WHERE organization_id = $1 AND id = $2`,
          [permission.auth.organizationId, id, uploaded.publicId, uploaded.accountName, uploaded.format]
        );
      } catch (error) {
        await deleteCommunityPrivatePhoto({ publicId: uploaded.publicId, organizationId: permission.auth.organizationId, accountName: uploaded.accountName }).catch(() => {});
        throw error;
      }
      if (member.photo_public_id) await deleteCommunityPrivatePhoto({ publicId: member.photo_public_id, organizationId: permission.auth.organizationId, accountName: member.photo_cloudinary_account }).catch((error) => console.error('[Member photo] old image cleanup failed:', error.message));
      return NextResponse.json({ success: true, photo_url: `/api/members/${id}/photo` }, { status: 201, headers });
    });
  } catch (error) {
    if (error instanceof TypeError) return NextResponse.json({ success: false, error: error.message }, { status: 400, headers });
    console.error('[Member photo] POST error:', error.message);
    return NextResponse.json({ success: false, error: error.message || 'Could not save member photo' }, { status: 500, headers });
  }
}

export async function DELETE(request, { params }) {
  try {
    const permission = await requirePermission(request, 'members.manage');
    if (permission instanceof NextResponse) return permission;
    const { id } = await params;
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const member = await getMember(permission.auth.organizationId, id);
      if (!member) return NextResponse.json({ success: false, error: 'Member not found' }, { status: 404, headers });
      if (member.photo_public_id) await deleteCommunityPrivatePhoto({ publicId: member.photo_public_id, organizationId: permission.auth.organizationId, accountName: member.photo_cloudinary_account });
      await query(
        `UPDATE public.members
            SET photo_public_id = NULL, photo_cloudinary_account = NULL, photo_format = NULL,
                photo_uploaded_at = NULL, photo_url = NULL, updated_at = NOW()
          WHERE organization_id = $1 AND id = $2`,
        [permission.auth.organizationId, id]
      );
      return NextResponse.json({ success: true, photo_url: null }, { headers });
    });
  } catch (error) {
    console.error('[Member photo] DELETE error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not delete member photo' }, { status: 500, headers });
  }
}
