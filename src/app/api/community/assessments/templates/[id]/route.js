import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore={headers:{'Cache-Control':'private, no-store'}};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function normalizeFields(input){
  if(!Array.isArray(input)||input.length<1||input.length>100)throw new Error('Add between 1 and 100 assessment questions');
  const keys=new Set();return input.map((field)=>{const key=String(field.key||'').trim(),label=String(field.label||'').trim(),type=String(field.type||'text');
    if(!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key)||keys.has(key))throw new Error('Question keys must be unique and use letters, numbers or underscores');
    if(!label||label.length>180)throw new Error('Each question needs a label under 180 characters');
    if(!['text','textarea','number','date','boolean','select'].includes(type))throw new Error('Invalid assessment question type');keys.add(key);
    const options=type==='select'?(Array.isArray(field.options)?field.options.map((option)=>String(option).trim()).filter(Boolean).slice(0,40):[]):[];
    if(type==='select'&&options.length<2)throw new Error(`Add at least two options for “${label}”`);
    return {key,label,type,required:field.required===true,...(type==='select'?{options}:{})};});
}

export async function PATCH(request,{params}){
  const permission=await requirePermission(request,'community_assessments.templates_manage');if(permission instanceof NextResponse)return permission;
  const {id}=await params;if(!uuid.test(id))return NextResponse.json({success:false,error:'Invalid template'},{status:400,...noStore});
  let body;try{body=await request.json();}catch{return NextResponse.json({success:false,error:'Invalid request body'},{status:400,...noStore});}
  const fields=[];const values=[permission.auth.organizationId,id];const add=(column,value,cast='')=>{values.push(value);fields.push(`${column}=$${values.length}${cast}`);};
  if(Object.hasOwn(body,'name')){const name=String(body.name||'').trim();if(!name||name.length>180)return NextResponse.json({success:false,error:'Template name is required and must be under 180 characters'},{status:400,...noStore});add('name',name);}
  if(Object.hasOwn(body,'description'))add('description',String(body.description||'').trim()||null);
  if(Object.hasOwn(body,'fields')){try{add('fields',JSON.stringify(normalizeFields(body.fields)),'::jsonb');}catch(error){return NextResponse.json({success:false,error:error.message},{status:400,...noStore});}}
  if(Object.hasOwn(body,'is_active')){if(typeof body.is_active!=='boolean')return NextResponse.json({success:false,error:'Invalid active state'},{status:400,...noStore});add('is_active',body.is_active);}
  if(!fields.length)return NextResponse.json({success:false,error:'No template changes provided'},{status:400,...noStore});
  try{return await runWithOrganizationContext(permission.auth.organizationId,async()=>{
    const result=await query(`UPDATE public.community_assessment_templates SET ${fields.join(',')},updated_by=$${values.push(permission.auth.userId)}::uuid,updated_at=NOW()
      WHERE organization_id=$1 AND id=$2 RETURNING *`,values);
    if(!result.rows[0])return NextResponse.json({success:false,error:'Assessment template not found'},{status:404,...noStore});
    await query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id)
      VALUES($1,$2,'assessment_template.update','assessment_template',$3)`,[permission.auth.organizationId,permission.auth.userId,id]);
    return NextResponse.json({success:true,data:result.rows[0]},noStore);
  });}catch(error){console.error('[Community assessments] Template PATCH error:',error.message);return NextResponse.json({success:false,error:'Could not update assessment template'},{status:500,...noStore});}
}
