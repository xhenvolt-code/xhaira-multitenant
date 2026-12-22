import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore={headers:{'Cache-Control':'private, no-store'}};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validDate=(value)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||'')))return false;const date=new Date(`${value}T00:00:00.000Z`);return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;};
function validateResponses(fields,responses,complete){
  if(!responses||typeof responses!=='object'||Array.isArray(responses))throw new Error('Assessment answers are required');
  const allowed=new Set(fields.map((field)=>field.key));
  if(Object.keys(responses).some((key)=>!allowed.has(key)))throw new Error('Answers contain fields that are not in this template');
  const clean={};
  for(const field of fields){let value=responses[field.key];
    if(value===undefined||value===null||value===''){if(complete&&field.required)throw new Error(`Answer “${field.label}” before completing the assessment`);continue;}
    if(field.type==='boolean'){if(typeof value!=='boolean')throw new Error(`Answer “${field.label}” must be yes or no`);}
    else if(field.type==='number'){value=Number(value);if(!Number.isFinite(value))throw new Error(`Answer “${field.label}” must be a number`);}
    else {value=String(value).trim();if(value.length>4000)throw new Error(`Answer “${field.label}” is too long`);if(field.type==='date'&&!validDate(value))throw new Error(`Answer “${field.label}” must be a valid date`);if(field.type==='select'&&!field.options.includes(value))throw new Error(`Choose a valid option for “${field.label}”`);}
    clean[field.key]=value;
  }
  return clean;
}

export async function GET(request){
  const permission=await requirePermission(request,'community_assessments.view');if(permission instanceof NextResponse)return permission;
  const params=new URL(request.url).searchParams;const beneficiaryId=String(params.get('beneficiaryId')||'');const templateId=String(params.get('templateId')||'');
  if((beneficiaryId&&!uuid.test(beneficiaryId))||(templateId&&!uuid.test(templateId)))return NextResponse.json({success:false,error:'Invalid beneficiary or template'},{status:400,...noStore});
  try{return await runWithOrganizationContext(permission.auth.organizationId,async()=>{
    const result=await query(`SELECT a.id,a.assessment_number,a.beneficiary_id,a.template_id,a.template_fields,a.assessed_on,a.status,a.responses,a.summary,a.assessed_by,a.created_at,
      t.name AS template_name,b.beneficiary_number,b.first_name,b.middle_name,b.last_name,u.name AS assessor_name
      FROM public.community_assessments a
      JOIN public.community_assessment_templates t ON t.organization_id=a.organization_id AND t.id=a.template_id
      JOIN public.community_beneficiaries b ON b.organization_id=a.organization_id AND b.id=a.beneficiary_id
      LEFT JOIN public.users u ON u.organization_id=a.organization_id AND u.id=a.assessed_by
      WHERE a.organization_id=$1 AND ($2::boolean OR b.created_by=$3 OR b.assigned_officer_id=$3)
        AND ($4::uuid IS NULL OR a.beneficiary_id=$4) AND ($5::uuid IS NULL OR a.template_id=$5)
      ORDER BY a.assessed_on DESC,a.created_at DESC`,[permission.auth.organizationId,permission.dataScope==='GLOBAL',permission.auth.userId,beneficiaryId||null,templateId||null]);
    return NextResponse.json({success:true,data:result.rows},noStore);
  });}catch(error){console.error('[Community assessments] GET error:',error.message);return NextResponse.json({success:false,error:'Could not load assessments. Confirm migration 1000 has been applied.'},{status:500,...noStore});}
}

export async function POST(request){
  const permission=await requirePermission(request,'community_assessments.create');if(permission instanceof NextResponse)return permission;
  let body;try{body=await request.json();}catch{return NextResponse.json({success:false,error:'Invalid request body'},{status:400,...noStore});}
  const beneficiaryId=String(body.beneficiary_id||'');const templateId=String(body.template_id||'');const assessedOn=String(body.assessed_on||new Date().toISOString().slice(0,10));const status=String(body.status||'completed');
  if(!uuid.test(beneficiaryId)||!uuid.test(templateId))return NextResponse.json({success:false,error:'Select a beneficiary and assessment template'},{status:400,...noStore});
  if(!validDate(assessedOn))return NextResponse.json({success:false,error:'Enter a valid assessment date'},{status:400,...noStore});
  if(!['draft','completed','follow_up_required'].includes(status))return NextResponse.json({success:false,error:'Invalid assessment status'},{status:400,...noStore});
  const org=permission.auth.organizationId;
  try{return await runWithOrganizationContext(org,async()=>{
    const beneficiary=await query(`SELECT id FROM public.community_beneficiaries WHERE organization_id=$1 AND id=$2 AND archived_at IS NULL AND ($3::boolean OR created_by=$4 OR assigned_officer_id=$4)`,[org,beneficiaryId,permission.dataScope==='GLOBAL',permission.auth.userId]);
    if(!beneficiary.rows[0])return NextResponse.json({success:false,error:'Beneficiary not found or outside your data scope'},{status:404,...noStore});
    const template=await query(`SELECT id,name,fields FROM public.community_assessment_templates WHERE organization_id=$1 AND id=$2 AND is_active`,[org,templateId]);
    if(!template.rows[0])return NextResponse.json({success:false,error:'Assessment template is unavailable'},{status:404,...noStore});
    let responses;try{responses=validateResponses(template.rows[0].fields,body.responses,status!=='draft');}catch(error){return NextResponse.json({success:false,error:error.message},{status:400,...noStore});}
    const id=randomUUID();const number=`ASM-${randomUUID().replaceAll('-','').slice(0,10).toUpperCase()}`;const summary=String(body.summary||'').trim()||null;
    if(summary&&summary.length>4000)return NextResponse.json({success:false,error:'Summary must be under 4,000 characters'},{status:400,...noStore});
    const client=await getPool().connect();
    try{await client.query('BEGIN');const result=await client.query(`INSERT INTO public.community_assessments
      (organization_id,id,assessment_number,beneficiary_id,template_id,template_fields,assessed_on,status,responses,summary,assessed_by)
      VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::date,$8,$9::jsonb,$10,$11) RETURNING *`,
    [org,id,number,beneficiaryId,templateId,JSON.stringify(template.rows[0].fields),assessedOn,status,JSON.stringify(responses),summary,permission.auth.userId]);
      await client.query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id,details) VALUES($1,$2,'assessment.create','beneficiary',$3,jsonb_build_object('assessment_number',$4::text,'status',$5::text))`,[org,permission.auth.userId,beneficiaryId,number,status]);
      await client.query('COMMIT');return NextResponse.json({success:true,data:result.rows[0]},{status:201,...noStore});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{await client.release();}
  });}catch(error){console.error('[Community assessments] POST error:',error.message);return NextResponse.json({success:false,error:'Could not save assessment'},{status:500,...noStore});}
}
