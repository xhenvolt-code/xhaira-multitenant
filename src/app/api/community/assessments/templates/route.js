import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore={headers:{'Cache-Control':'private, no-store'}};
const normalizeFields=(input)=>{
  if(!Array.isArray(input)||input.length<1||input.length>100)throw new Error('Add between 1 and 100 assessment questions');
  const keys=new Set();
  return input.map((field)=>{
    const key=String(field.key||'').trim();const label=String(field.label||'').trim();const type=String(field.type||'text');
    if(!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key)||keys.has(key))throw new Error('Question keys must be unique and use letters, numbers or underscores');
    if(!label||label.length>180)throw new Error('Each question needs a label under 180 characters');
    if(!['text','textarea','number','date','boolean','select'].includes(type))throw new Error('Invalid assessment question type');
    keys.add(key);
    const options=type==='select'?(Array.isArray(field.options)?field.options.map((option)=>String(option).trim()).filter(Boolean).slice(0,40):[]):[];
    if(type==='select'&&options.length<2)throw new Error(`Add at least two options for “${label}”`);
    return {key,label,type,required:field.required===true,...(type==='select'?{options}:{})};
  });
};

export async function GET(request){
  const permission=await requirePermission(request,'community_assessments.view');
  if(permission instanceof NextResponse)return permission;
  try{return await runWithOrganizationContext(permission.auth.organizationId,async()=>{
    const result=await query(`SELECT t.id,t.template_code,t.name,t.description,t.fields,t.is_active,t.created_at,
      (SELECT COUNT(*)::int FROM public.community_assessments a WHERE a.organization_id=t.organization_id AND a.template_id=t.id) AS assessment_count
      FROM public.community_assessment_templates t WHERE t.organization_id=$1 ORDER BY t.is_active DESC,t.name`,[permission.auth.organizationId]);
    return NextResponse.json({success:true,data:result.rows},noStore);
  });}catch(error){console.error('[Community assessments] Templates GET error:',error.message);return NextResponse.json({success:false,error:'Could not load assessment templates. Confirm migration 1000 has been applied.'},{status:500,...noStore});}
}

export async function POST(request){
  const permission=await requirePermission(request,'community_assessments.templates_manage');
  if(permission instanceof NextResponse)return permission;
  let body;try{body=await request.json();}catch{return NextResponse.json({success:false,error:'Invalid request body'},{status:400,...noStore});}
  const name=String(body.name||'').trim();const description=String(body.description||'').trim()||null;
  if(!name||name.length>180)return NextResponse.json({success:false,error:'Template name is required and must be under 180 characters'},{status:400,...noStore});
  let fields;try{fields=normalizeFields(body.fields);}catch(error){return NextResponse.json({success:false,error:error.message},{status:400,...noStore});}
  return runWithOrganizationContext(permission.auth.organizationId,async()=>{
    const code=`ASM-${randomUUID().replaceAll('-','').slice(0,10).toUpperCase()}`;
    try{const result=await query(`INSERT INTO public.community_assessment_templates(organization_id,template_code,name,description,fields,created_by,updated_by)
      VALUES($1,$2,$3,$4,$5::jsonb,$6,$6) RETURNING *`,[permission.auth.organizationId,code,name,description,JSON.stringify(fields),permission.auth.userId]);
      await query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id)
        VALUES($1,$2,'assessment_template.create','assessment_template',$3)`,[permission.auth.organizationId,permission.auth.userId,result.rows[0].id]);
      return NextResponse.json({success:true,data:result.rows[0]},{status:201,...noStore});
    }catch(error){console.error('[Community assessments] Template POST error:',error.message);return NextResponse.json({success:false,error:'Could not save assessment template'},{status:500,...noStore});}
  });
}
