import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';
import { deleteCommunityPrivatePhoto, downloadCommunityPrivatePhoto, uploadCommunityPrivatePhoto } from '@/lib/community-private-photos.js';

export const runtime = 'nodejs';
const noStore = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function authorize(request, id, permissionName) {
  const permission = await requirePermission(request, permissionName);
  if (permission instanceof NextResponse) return { response: permission };
  if (!uuid.test(id)) return { response: NextResponse.json({ success: false, error: 'Beneficiary not found' }, { status: 404, headers: noStore }) };
  const beneficiary = await query(
    `SELECT id, created_by, assigned_officer_id, photo_public_id, photo_cloudinary_account, photo_format
       FROM public.community_beneficiaries
      WHERE organization_id = $1 AND id = $2 AND archived_at IS NULL`,
    [permission.auth.organizationId, id]
  );
  const person = beneficiary.rows[0];
  const inScope = person && (permission.dataScope === 'GLOBAL' || person.created_by === permission.auth.userId || person.assigned_officer_id === permission.auth.userId);
  if (!inScope) return { response: NextResponse.json({ success: false, error: 'Beneficiary not found' }, { status: 404, headers: noStore }) };
  return { permission, person };
}

export async function GET(request, { params }) {
  const { id } = await params;
  try {
    const permission = await requirePermission(request, 'beneficiaries.sensitive_view');
    const mediaPermission = await requirePermission(request, 'beneficiaries.media_manage');
    if (permission instanceof NextResponse && mediaPermission instanceof NextResponse) return permission;
    const scopedPermission = permission instanceof NextResponse ? mediaPermission : permission;
    return await runWithOrganizationContext(scopedPermission.auth.organizationId, async () => {
      const authorized = await authorize(request, id, permission instanceof NextResponse ? 'beneficiaries.media_manage' : 'beneficiaries.sensitive_view');
      if (authorized.response) return authorized.response;
      const photo = authorized.person;
      if (!photo.photo_public_id) return NextResponse.json({ success: false, error: 'Photo not found' }, { status: 404, headers: noStore });
      const remote = await downloadCommunityPrivatePhoto({ publicId: photo.photo_public_id, organizationId: scopedPermission.auth.organizationId, accountName: photo.photo_cloudinary_account, format: photo.photo_format });
      if (!remote.ok) return NextResponse.json({ success: false, error: 'Photo could not be loaded' }, { status: 502, headers: noStore });
      await query(`INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id) VALUES ($1,$2,'beneficiary.photo_view','beneficiary',$3)`, [scopedPermission.auth.organizationId, scopedPermission.auth.userId, id]);
      return new Response(remote.body, { status: 200, headers: { ...noStore, 'Content-Type': remote.headers.get('content-type') || 'application/octet-stream' } });
    });
  } catch (error) {
    console.error('[Community beneficiary photo] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load beneficiary photo' }, { status: 500, headers: noStore });
  }
}

export async function POST(request, { params }) {
  const { id } = await params;
  try {
    const uploader = await requirePermission(request, 'beneficiaries.media_manage');
    if (uploader instanceof NextResponse) return uploader;
    return await runWithOrganizationContext(uploader.auth.organizationId, async () => {
      const authorized = await authorize(request, id, 'beneficiaries.media_manage');
      if (authorized.response) return authorized.response;
      const form = await request.formData();
      const file = form.get('file');
      if (!file || typeof file.arrayBuffer !== 'function') return NextResponse.json({ success: false, error: 'Select a photo to upload' }, { status: 400, headers: noStore });
      const organizationId = authorized.permission.auth.organizationId;
      const uploaded = await uploadCommunityPrivatePhoto({ file, organizationId, folder: `xhaira/${organizationId}/community/beneficiaries/${id}` });
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        await client.query(`UPDATE public.community_beneficiaries SET photo_public_id=$3, photo_cloudinary_account=$4, photo_format=$5, photo_uploaded_at=NOW(), photo_url=NULL, updated_by=$2, updated_at=NOW() WHERE organization_id=$1 AND id=$6`, [organizationId, authorized.permission.auth.userId, uploaded.publicId, uploaded.accountName, uploaded.format, id]);
        await client.query(`INSERT INTO public.community_audit_events (organization_id, actor_user_id, action, entity_type, entity_id) VALUES ($1,$2,'beneficiary.photo_upload','beneficiary',$3)`, [organizationId, authorized.permission.auth.userId, id]);
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK').catch(() => {}); await deleteCommunityPrivatePhoto({ publicId: uploaded.publicId, organizationId, accountName: uploaded.accountName }).catch(() => {}); throw error; }
      finally { client.release(); }
      if (authorized.person.photo_public_id) await deleteCommunityPrivatePhoto({ publicId: authorized.person.photo_public_id, organizationId, accountName: authorized.person.photo_cloudinary_account }).catch((error) => console.error('[Community beneficiary photo] old photo cleanup failed:', error.message));
      return NextResponse.json({ success: true, photo_url: `/api/community/beneficiaries/${id}/photo` }, { status: 201, headers: noStore });
    });
  } catch (error) {
    if (error instanceof TypeError) return NextResponse.json({ success: false, error: error.message }, { status: 400, headers: noStore });
    console.error('[Community beneficiary photo] POST error:', error.message);
    return NextResponse.json({ success: false, error: error.message || 'Could not upload photo' }, { status: 500, headers: noStore });
  }
}
