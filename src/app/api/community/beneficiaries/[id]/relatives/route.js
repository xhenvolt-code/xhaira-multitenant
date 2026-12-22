import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request, { params }) {
  const permission = await requirePermission(request, 'beneficiaries.sensitive_view');
  if (permission instanceof NextResponse) return permission;
  const { id } = await params;
  if (!uuid.test(id)) return NextResponse.json({ success: false, error: 'Beneficiary not found' }, { status: 404, ...noStore });
  return runWithOrganizationContext(permission.auth.organizationId, async () => {
    const result = await query(`SELECT b.created_by, b.assigned_officer_id FROM public.community_beneficiaries b WHERE b.organization_id=$1 AND b.id=$2 AND b.archived_at IS NULL`, [permission.auth.organizationId,id]);
    const b = result.rows[0];
    if (!b || (permission.dataScope !== 'GLOBAL' && b.created_by !== permission.auth.userId && b.assigned_officer_id !== permission.auth.userId)) return NextResponse.json({ success:false,error:'Beneficiary not found' },{status:404,...noStore});
    const relatives = await query(`SELECT id, relative_name, relationship, phone, is_guardian, photo_consent_status, photo_consent_given_by, photo_consent_relationship, photo_consent_at, (photo_public_id IS NOT NULL) AS has_photo FROM public.community_beneficiary_relatives WHERE organization_id=$1 AND beneficiary_id=$2 AND is_active=TRUE ORDER BY is_guardian DESC,created_at`, [permission.auth.organizationId,id]);
    return NextResponse.json({success:true,data:relatives.rows.map((r)=>({...r,photo_url:r.has_photo?`/api/community/beneficiaries/${id}/relatives/${r.id}/photo`:null}))},noStore);
  });
}

export async function POST(request, { params }) {
  const permission = await requirePermission(request, 'beneficiaries.media_manage');
  if (permission instanceof NextResponse) return permission;
  const { id } = await params;
  if (!uuid.test(id)) return NextResponse.json({ success:false,error:'Beneficiary not found' },{status:404,...noStore});
  const body = await request.json();
  const relativeName = String(body.relative_name || '').trim();
  const relationship = String(body.relationship || '').trim();
  if (!relativeName || !relationship) return NextResponse.json({success:false,error:'Relative name and relationship are required'},{status:400,...noStore});
  if (body.photo_consent_status === 'consented' && (!String(body.photo_consent_given_by||'').trim() || !String(body.photo_consent_relationship||'').trim())) return NextResponse.json({success:false,error:'Record who gave photo consent and their relationship'},{status:400,...noStore});
  return runWithOrganizationContext(permission.auth.organizationId,async()=>{
    const b=await query(`SELECT created_by,assigned_officer_id FROM public.community_beneficiaries WHERE organization_id=$1 AND id=$2 AND archived_at IS NULL`,[permission.auth.organizationId,id]);
    if(!b.rows[0]||(permission.dataScope!=='GLOBAL'&&b.rows[0].created_by!==permission.auth.userId&&b.rows[0].assigned_officer_id!==permission.auth.userId))return NextResponse.json({success:false,error:'Beneficiary not found'},{status:404,...noStore});
    const consent=body.photo_consent_status==='consented';
    const saved=await query(`INSERT INTO public.community_beneficiary_relatives (organization_id,beneficiary_id,relative_name,relationship,phone,is_guardian,photo_consent_status,photo_consent_given_by,photo_consent_relationship,photo_consent_at,created_by,updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7::text,$8,$9,CASE WHEN $7::text='consented' THEN NOW() ELSE NULL END,$10,$10) RETURNING id,relative_name,relationship,phone,is_guardian,photo_consent_status`,[permission.auth.organizationId,id,relativeName,relationship,String(body.phone||'').trim()||null,Boolean(body.is_guardian),consent?'consented':(body.photo_consent_status==='declined'?'declined':'not_recorded'),consent?String(body.photo_consent_given_by).trim():null,consent?String(body.photo_consent_relationship).trim():null,permission.auth.userId]);
    await query(`INSERT INTO public.community_audit_events (organization_id,actor_user_id,action,entity_type,entity_id) VALUES ($1,$2,'beneficiary.relative_add','beneficiary',$3)`,[permission.auth.organizationId,permission.auth.userId,id]);
    return NextResponse.json({success:true,data:saved.rows[0]},{status:201,...noStore});
  });
}
