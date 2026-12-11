import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore={headers:{'Cache-Control':'private, no-store'}};

export async function GET(request){
  let permission=await requirePermission(request,'community_officers.view');
  for(const key of ['community_programmes.create','community_programmes.update','community_projects.create','community_projects.update','community_cases.create','community_cases.update']){
    if(!(permission instanceof NextResponse))break;
    permission=await requirePermission(request,key);
  }
  if(permission instanceof NextResponse)return permission;
  return runWithOrganizationContext(permission.auth.organizationId,async()=>{
    try{
      const result=await query(`SELECT u.id,u.name,u.email,
        (SELECT COUNT(*)::int FROM public.community_beneficiaries b WHERE b.organization_id=u.organization_id AND b.assigned_officer_id=u.id AND b.archived_at IS NULL) AS assigned_beneficiaries,
        (SELECT COUNT(*)::int FROM public.community_households h WHERE h.organization_id=u.organization_id AND h.assigned_officer_id=u.id AND h.archived_at IS NULL) AS assigned_households,
        (SELECT COUNT(*)::int FROM public.community_cases c WHERE c.organization_id=u.organization_id AND c.assigned_to_user_id=u.id AND c.status<>'closed') AS open_cases,
        (SELECT COUNT(*)::int FROM public.community_programme_officers po WHERE po.organization_id=u.organization_id AND po.user_id=u.id) AS programmes,
        (SELECT COUNT(*)::int FROM public.community_project_team xo WHERE xo.organization_id=u.organization_id AND xo.user_id=u.id) AS projects
        FROM public.users u WHERE u.organization_id=$1 AND COALESCE(u.is_active,TRUE)=TRUE ORDER BY u.name`,
      [permission.auth.organizationId]);
      return NextResponse.json({success:true,data:result.rows},noStore);
    }catch(error){
      console.error('[Community officers] GET error:',error.message);
      return NextResponse.json({success:false,error:'Could not load community officers. Confirm community schema migrations have been applied.'},{status:500,...noStore});
    }
  });
}

export async function POST(request){
  const permission=await requirePermission(request,'community_officers.assign');
  if(permission instanceof NextResponse)return permission;
  let body;try{body=await request.json();}catch{return NextResponse.json({success:false,error:'Invalid request body'},{status:400,...noStore});}
  const beneficiaryId=String(body.beneficiary_id||'');
  const officerId=String(body.officer_id||'')||null;
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if(!uuid.test(beneficiaryId)||(officerId&&!uuid.test(officerId)))return NextResponse.json({success:false,error:'Select a valid beneficiary and officer'},{status:400,...noStore});
  return runWithOrganizationContext(permission.auth.organizationId,async()=>{
    try{
      if(officerId){const officer=await query(`SELECT id FROM public.users WHERE organization_id=$1 AND id=$2 AND COALESCE(is_active,TRUE)`,[permission.auth.organizationId,officerId]);if(!officer.rows[0])return NextResponse.json({success:false,error:'Officer is unavailable'},{status:400,...noStore});}
      const result=await query(`UPDATE public.community_beneficiaries b SET assigned_officer_id=$3,updated_by=$4,updated_at=NOW()
        WHERE b.organization_id=$1 AND b.id=$2 AND b.archived_at IS NULL
          AND ($5::boolean OR b.created_by=$4 OR b.assigned_officer_id=$4)
        RETURNING b.id,b.beneficiary_number,b.first_name,b.middle_name,b.last_name,b.assigned_officer_id`,
      [permission.auth.organizationId,beneficiaryId,officerId,permission.auth.userId,permission.dataScope==='GLOBAL']);
      if(!result.rows[0])return NextResponse.json({success:false,error:'Beneficiary not found or outside your data scope'},{status:404,...noStore});
      await query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id,details)
        VALUES($1,$2,'beneficiary.officer_assign','beneficiary',$3,jsonb_build_object('assigned_officer_id',$4::uuid))`,
      [permission.auth.organizationId,permission.auth.userId,beneficiaryId,officerId]);
      return NextResponse.json({success:true,data:result.rows[0]},noStore);
    }catch(error){console.error('[Community officers] POST error:',error.message);return NextResponse.json({success:false,error:'Could not assign community officer'},{status:500,...noStore});}
  });
}
