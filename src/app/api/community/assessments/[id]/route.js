import { NextResponse } from 'next/server';
import { getPool } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore={headers:{'Cache-Control':'private, no-store'}};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validDate=(value)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||'')))return false;const date=new Date(`${value}T00:00:00.000Z`);return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;};
function cleanResponses(fields,responses,complete){
  if(!responses||typeof responses!=='object'||Array.isArray(responses))throw new Error('Assessment answers are required');
  const keys=new Set(fields.map((field)=>field.key));if(Object.keys(responses).some((key)=>!keys.has(key)))throw new Error('Answers contain fields outside this template');
  const clean={};for(const field of fields){let value=responses[field.key];if(value===undefined||value===null||value===''){if(complete&&field.required)throw new Error(`Answer “${field.label}” before completing`);continue;}
    if(field.type==='boolean'){if(typeof value!=='boolean')throw new Error(`Answer “${field.label}” must be yes or no`);}
    else if(field.type==='number'){value=Number(value);if(!Number.isFinite(value))throw new Error(`Answer “${field.label}” must be a number`);}
    else{value=String(value).trim();if(value.length>4000)throw new Error(`Answer “${field.label}” is too long`);if(field.type==='date'&&!validDate(value))throw new Error(`Answer “${field.label}” must be a valid date`);if(field.type==='select'&&!field.options.includes(value))throw new Error(`Choose an option for “${field.label}”`);}
    clean[field.key]=value;
  }return clean;
}

export async function PATCH(request,{params}){
  const permission=await requirePermission(request,'community_assessments.create');if(permission instanceof NextResponse)return permission;
  const {id}=await params;if(!uuid.test(id))return NextResponse.json({success:false,error:'Invalid assessment'},{status:400,...noStore});
  let body;try{body=await request.json();}catch{return NextResponse.json({success:false,error:'Invalid request body'},{status:400,...noStore});}
  const assessedOn=String(body.assessed_on||'');const status=String(body.status||'draft');const summary=String(body.summary||'').trim()||null;
  if(!validDate(assessedOn)||!['draft','completed','follow_up_required'].includes(status))return NextResponse.json({success:false,error:'Enter a valid date and status'},{status:400,...noStore});
  if(summary&&summary.length>4000)return NextResponse.json({success:false,error:'Summary must be under 4,000 characters'},{status:400,...noStore});
  try{return await runWithOrganizationContext(permission.auth.organizationId,async()=>{
    const client=await getPool().connect();try{await client.query('BEGIN');
      const found=await client.query(`SELECT a.*,b.created_by,b.assigned_officer_id FROM public.community_assessments a JOIN public.community_beneficiaries b ON b.organization_id=a.organization_id AND b.id=a.beneficiary_id WHERE a.organization_id=$1 AND a.id=$2 FOR UPDATE OF a`,[permission.auth.organizationId,id]);
      const record=found.rows[0];if(!record||(permission.dataScope!=='GLOBAL'&&record.created_by!==permission.auth.userId&&record.assigned_officer_id!==permission.auth.userId)){await client.query('ROLLBACK');return NextResponse.json({success:false,error:'Assessment not found'},{status:404,...noStore});}
      if(record.status!=='draft'){await client.query('ROLLBACK');return NextResponse.json({success:false,error:'Only draft assessments can be edited'},{status:409,...noStore});}
      let responses;try{responses=cleanResponses(record.template_fields,body.responses,status!=='draft');}catch(error){await client.query('ROLLBACK');return NextResponse.json({success:false,error:error.message},{status:400,...noStore});}
      const result=await client.query(`UPDATE public.community_assessments SET assessed_on=$3::date,status=$4,responses=$5::jsonb,summary=$6,updated_at=NOW() WHERE organization_id=$1 AND id=$2 RETURNING *`,[permission.auth.organizationId,id,assessedOn,status,JSON.stringify(responses),summary]);
      await client.query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id) VALUES($1,$2,'assessment.update','beneficiary',$3)`,[permission.auth.organizationId,permission.auth.userId,record.beneficiary_id]);
      await client.query('COMMIT');return NextResponse.json({success:true,data:result.rows[0]},noStore);
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{await client.release();}
  });}catch(error){console.error('[Community assessments] PATCH error:',error.message);return NextResponse.json({success:false,error:'Could not update draft assessment'},{status:500,...noStore});}
}
