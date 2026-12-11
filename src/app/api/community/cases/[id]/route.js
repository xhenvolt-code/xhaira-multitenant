import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore={headers:{'Cache-Control':'private, no-store'}};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validDate=(value)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||'')))return false;const parsed=new Date(`${value}T00:00:00.000Z`);return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;};

export async function GET(request,{params}){
  const permission=await requirePermission(request,'community_cases.view');
  if(permission instanceof NextResponse)return permission;
  const {id}=await params;
  if(!uuid.test(id))return NextResponse.json({success:false,error:'Invalid case'},{status:400,...noStore});
  try{return await runWithOrganizationContext(permission.auth.organizationId,async()=>{
    const result=await query(`SELECT c.id,c.case_number,c.beneficiary_id,c.title,c.case_type,c.priority,c.status,
      c.opened_on,c.next_review_on,c.assigned_to_user_id,c.opened_by_user_id,c.closure_summary,c.closed_at,c.created_at,c.updated_at,
      b.beneficiary_number,b.first_name,b.middle_name,b.last_name,
      assigned.name AS assigned_to_name,opened.name AS opened_by_name
      FROM public.community_cases c
      JOIN public.community_beneficiaries b ON b.organization_id=c.organization_id AND b.id=c.beneficiary_id
      LEFT JOIN public.users assigned ON assigned.organization_id=c.organization_id AND assigned.id=c.assigned_to_user_id
      LEFT JOIN public.users opened ON opened.organization_id=c.organization_id AND opened.id=c.opened_by_user_id
      WHERE c.organization_id=$1 AND c.id=$2
        AND ($3::boolean OR c.opened_by_user_id=$4 OR c.assigned_to_user_id=$4)`,
      [permission.auth.organizationId, id, permission.dataScope==='GLOBAL', permission.auth.userId]);
    if(!result.rows[0])return NextResponse.json({success:false,error:'Case not found'},{status:404,...noStore});
    return NextResponse.json({success:true,data:result.rows[0]},noStore);
  });}catch(error){console.error('[Community cases] GET detail error:',error.message);return NextResponse.json({success:false,error:'Could not load case'},{status:500,...noStore});}
}

export async function PATCH(request,{params}){
  const permission=await requirePermission(request,'community_cases.update');
  if(permission instanceof NextResponse)return permission;
  const {id}=await params;
  if(!uuid.test(id))return NextResponse.json({success:false,error:'Invalid case'},{status:400,...noStore});
  let body;try{body=await request.json();}catch{return NextResponse.json({success:false,error:'Invalid request body'},{status:400,...noStore});}
  const fields=[];const values=[permission.auth.organizationId,id];
  const add=(column,value,cast='')=>{values.push(value);fields.push(`${column}=$${values.length}${cast}`);};
  if(Object.hasOwn(body,'status')){
    if(!['open','on_hold','closed'].includes(body.status))return NextResponse.json({success:false,error:'Invalid case status'},{status:400,...noStore});
    add('status',body.status);add('closed_at',body.status==='closed'?new Date().toISOString():null);
  }
  if(Object.hasOwn(body,'priority')){if(!['low','normal','high','urgent'].includes(body.priority))return NextResponse.json({success:false,error:'Invalid priority'},{status:400,...noStore});add('priority',body.priority);}
  if(Object.hasOwn(body,'assigned_to_user_id')){const assignee=String(body.assigned_to_user_id||'')||null;if(assignee&&!uuid.test(assignee))return NextResponse.json({success:false,error:'Invalid case officer'},{status:400,...noStore});add('assigned_to_user_id',assignee,'::uuid');}
  if(Object.hasOwn(body,'next_review_on')){const review=String(body.next_review_on||'')||null;if(review&&!validDate(review))return NextResponse.json({success:false,error:'Invalid review date'},{status:400,...noStore});add('next_review_on',review,'::date');}
  if(Object.hasOwn(body,'closure_summary')){const summary=String(body.closure_summary||'').trim()||null;if(summary&&summary.length>4000)return NextResponse.json({success:false,error:'Closure summary must be under 4,000 characters'},{status:400,...noStore});add('closure_summary',summary);}
  if(!fields.length)return NextResponse.json({success:false,error:'No supported case changes provided'},{status:400,...noStore});
  try{return await runWithOrganizationContext(permission.auth.organizationId,async()=>{
    const current=await query(`SELECT opened_on::text AS opened_on FROM public.community_cases WHERE organization_id=$1 AND id=$2
      AND ($3::boolean OR opened_by_user_id=$4 OR assigned_to_user_id=$4)`,
    [permission.auth.organizationId,id,permission.dataScope==='GLOBAL',permission.auth.userId]);
    if(!current.rows[0])return NextResponse.json({success:false,error:'Case not found'},{status:404,...noStore});
    if(Object.hasOwn(body,'next_review_on')&&body.next_review_on&&String(body.next_review_on)<String(current.rows[0].opened_on).slice(0,10))
      return NextResponse.json({success:false,error:'Review date cannot precede the case opening date'},{status:400,...noStore});
    if(Object.hasOwn(body,'assigned_to_user_id')&&body.assigned_to_user_id){const officer=await query(`SELECT id FROM public.users WHERE organization_id=$1 AND id=$2 AND COALESCE(is_active,TRUE)`,[permission.auth.organizationId,body.assigned_to_user_id]);if(!officer.rows[0])return NextResponse.json({success:false,error:'Case officer is unavailable'},{status:400,...noStore});}
    const client=await getPool().connect();
    try{
      await client.query('BEGIN');
      const saved=await client.query(`UPDATE public.community_cases SET ${fields.join(',')},updated_at=NOW()
        WHERE organization_id=$1 AND id=$2 AND ($${values.length+1}::boolean OR opened_by_user_id=$${values.length+2} OR assigned_to_user_id=$${values.length+2}) RETURNING *`,
      [...values,permission.dataScope==='GLOBAL',permission.auth.userId]);
      if(!saved.rows[0]){await client.query('ROLLBACK');return NextResponse.json({success:false,error:'Case not found'},{status:404,...noStore});}
      await client.query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id)
        VALUES($1,$2,'case.update','case',$3)`,[permission.auth.organizationId,permission.auth.userId,id]);
      await client.query('COMMIT');
      return NextResponse.json({success:true,data:saved.rows[0]},noStore);
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{await client.release();}
  });}catch(error){console.error('[Community cases] PATCH error:',error.message);return NextResponse.json({success:false,error:'Could not update case'},{status:500,...noStore});}
}
