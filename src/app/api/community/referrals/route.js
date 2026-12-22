import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore={headers:{'Cache-Control':'private, no-store'}};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const types=new Set(['health','education','protection','legal','shelter','livelihood','other']);
const statuses=new Set(['pending','accepted','in_service','completed','declined','cancelled']);
const validDate=(value)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||'')))return false;const date=new Date(`${value}T00:00:00.000Z`);return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;};

export async function GET(request){
  const permission=await requirePermission(request,'community_referrals.view');if(permission instanceof NextResponse)return permission;
  const params=new URL(request.url).searchParams;const status=String(params.get('status')||'');const beneficiaryId=String(params.get('beneficiaryId')||'');
  if(status&&!statuses.has(status))return NextResponse.json({success:false,error:'Invalid referral status'},{status:400,...noStore});
  if(beneficiaryId&&!uuid.test(beneficiaryId))return NextResponse.json({success:false,error:'Invalid beneficiary'},{status:400,...noStore});
  try{return await runWithOrganizationContext(permission.auth.organizationId,async()=>{
    const result=await query(`SELECT r.id,r.referral_number,r.beneficiary_id,r.case_id,r.referral_type,r.receiving_organization,r.receiving_contact,r.contact_phone,r.reason,r.status,r.referred_on,r.follow_up_on,r.outcome_summary,r.created_by,r.created_at,
      b.beneficiary_number,b.first_name,b.middle_name,b.last_name,c.case_number,c.title AS case_title,u.name AS referred_by_name
      FROM public.community_referrals r JOIN public.community_beneficiaries b ON b.organization_id=r.organization_id AND b.id=r.beneficiary_id
      LEFT JOIN public.community_cases c ON c.organization_id=r.organization_id AND c.id=r.case_id
      LEFT JOIN public.users u ON u.organization_id=r.organization_id AND u.id=r.created_by
      WHERE r.organization_id=$1 AND ($2::boolean OR b.created_by=$3 OR b.assigned_officer_id=$3)
        AND ($4::text='' OR r.status=$4) AND ($5::uuid IS NULL OR r.beneficiary_id=$5)
      ORDER BY r.follow_up_on NULLS LAST,r.referred_on DESC,r.created_at DESC`,[permission.auth.organizationId,permission.dataScope==='GLOBAL',permission.auth.userId,status,beneficiaryId||null]);
    return NextResponse.json({success:true,data:result.rows},noStore);
  });}catch(error){console.error('[Community referrals] GET error:',error.message);return NextResponse.json({success:false,error:'Could not load referrals. Confirm migration 1000 has been applied.'},{status:500,...noStore});}
}

export async function POST(request){
  const permission=await requirePermission(request,'community_referrals.create');if(permission instanceof NextResponse)return permission;
  let body;try{body=await request.json();}catch{return NextResponse.json({success:false,error:'Invalid request body'},{status:400,...noStore});}
  const org=permission.auth.organizationId;const beneficiaryId=String(body.beneficiary_id||'');const caseId=String(body.case_id||'')||null;const type=String(body.referral_type||'other');
  const receiver=String(body.receiving_organization||'').trim();const reason=String(body.reason||'').trim();const referredOn=String(body.referred_on||new Date().toISOString().slice(0,10));const followUp=String(body.follow_up_on||'')||null;
  if(!uuid.test(beneficiaryId)||(caseId&&!uuid.test(caseId)))return NextResponse.json({success:false,error:'Select a beneficiary and valid case'},{status:400,...noStore});
  if(!types.has(type)||!receiver||receiver.length>180||!reason||reason.length>4000)return NextResponse.json({success:false,error:'Referral type, receiving organization and reason are required'},{status:400,...noStore});
  if(!validDate(referredOn)||(followUp&&(!validDate(followUp)||followUp<referredOn)))return NextResponse.json({success:false,error:'Enter valid dates; follow-up cannot precede referral date'},{status:400,...noStore});
  if(String(body.receiving_contact||'').length>180||String(body.contact_phone||'').length>40)return NextResponse.json({success:false,error:'Contact details are too long'},{status:400,...noStore});
  try{return await runWithOrganizationContext(org,async()=>{
    const beneficiary=await query(`SELECT id FROM public.community_beneficiaries WHERE organization_id=$1 AND id=$2 AND archived_at IS NULL AND ($3::boolean OR created_by=$4 OR assigned_officer_id=$4)`,[org,beneficiaryId,permission.dataScope==='GLOBAL',permission.auth.userId]);
    if(!beneficiary.rows[0])return NextResponse.json({success:false,error:'Beneficiary not found or outside your data scope'},{status:404,...noStore});
    if(caseId){const linkedCase=await query(`SELECT id FROM public.community_cases WHERE organization_id=$1 AND id=$2 AND beneficiary_id=$3`,[org,caseId,beneficiaryId]);if(!linkedCase.rows[0])return NextResponse.json({success:false,error:'The selected case does not belong to this beneficiary'},{status:400,...noStore});}
    const id=randomUUID(),number=`REF-${randomUUID().replaceAll('-','').slice(0,10).toUpperCase()}`;const client=await getPool().connect();
    try{await client.query('BEGIN');const saved=await client.query(`INSERT INTO public.community_referrals(organization_id,id,referral_number,beneficiary_id,case_id,referral_type,receiving_organization,receiving_contact,contact_phone,reason,referred_on,follow_up_on,created_by,updated_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::date,$12::date,$13,$13) RETURNING *`,[org,id,number,beneficiaryId,caseId,type,receiver,String(body.receiving_contact||'').trim()||null,String(body.contact_phone||'').trim()||null,reason,referredOn,followUp,permission.auth.userId]);
      await client.query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'referral.create','beneficiary',$3,jsonb_build_object('referral_number',$4::text))`,[org,permission.auth.userId,beneficiaryId,number]);await client.query('COMMIT');return NextResponse.json({success:true,data:saved.rows[0]},{status:201,...noStore});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{await client.release();}
  });}catch(error){console.error('[Community referrals] POST error:',error.message);return NextResponse.json({success:false,error:'Could not create referral'},{status:500,...noStore});}
}
