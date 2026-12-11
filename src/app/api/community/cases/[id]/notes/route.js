import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore={headers:{'Cache-Control':'private, no-store'}};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const noteTypes=new Set(['case_note','review','contact','decision']);

async function accessibleCase(permission,id){
  const result=await query(`SELECT id FROM public.community_cases WHERE organization_id=$1 AND id=$2
    AND ($3::boolean OR opened_by_user_id=$4 OR assigned_to_user_id=$4)`,
  [permission.auth.organizationId,id,permission.dataScope==='GLOBAL',permission.auth.userId]);
  return result.rows[0]||null;
}

export async function GET(request,{params}){
  const permission=await requirePermission(request,'community_cases.notes_view');
  if(permission instanceof NextResponse)return permission;
  const {id}=await params;if(!uuid.test(id))return NextResponse.json({success:false,error:'Invalid case'},{status:400,...noStore});
  try{return await runWithOrganizationContext(permission.auth.organizationId,async()=>{
    if(!await accessibleCase(permission,id))return NextResponse.json({success:false,error:'Case not found'},{status:404,...noStore});
    const result=await query(`SELECT n.id,n.note_type,n.note,n.created_at,n.created_by,u.name AS author_name
      FROM public.community_case_notes n LEFT JOIN public.users u ON u.organization_id=n.organization_id AND u.id=n.created_by
      WHERE n.organization_id=$1 AND n.case_id=$2 ORDER BY n.created_at DESC`,[permission.auth.organizationId,id]);
    return NextResponse.json({success:true,data:result.rows},noStore);
  });}catch(error){console.error('[Community cases] GET notes error:',error.message);return NextResponse.json({success:false,error:'Could not load confidential case notes'},{status:500,...noStore});}
}

export async function POST(request,{params}){
  const permission=await requirePermission(request,'community_cases.notes_manage');
  if(permission instanceof NextResponse)return permission;
  const {id}=await params;if(!uuid.test(id))return NextResponse.json({success:false,error:'Invalid case'},{status:400,...noStore});
  let body;try{body=await request.json();}catch{return NextResponse.json({success:false,error:'Invalid request body'},{status:400,...noStore});}
  const text=String(body.note||'').trim();const type=String(body.note_type||'case_note');
  if(!text||text.length>12000)return NextResponse.json({success:false,error:'Note is required and must be under 12,000 characters'},{status:400,...noStore});
  if(!noteTypes.has(type))return NextResponse.json({success:false,error:'Choose a valid note type'},{status:400,...noStore});
  try{return await runWithOrganizationContext(permission.auth.organizationId,async()=>{
    if(!await accessibleCase(permission,id))return NextResponse.json({success:false,error:'Case not found'},{status:404,...noStore});
    const noteId=randomUUID();const client=await getPool().connect();
    try{
      await client.query('BEGIN');
      const saved=await client.query(`INSERT INTO public.community_case_notes(organization_id,id,case_id,note_type,note,created_by)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING id,note_type,note,created_at`,
      [permission.auth.organizationId,noteId,id,type,text,permission.auth.userId]);
      await client.query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id)
        VALUES($1,$2,'case.note_add','case',$3)`,[permission.auth.organizationId,permission.auth.userId,id]);
      await client.query('COMMIT');
      return NextResponse.json({success:true,data:{...saved.rows[0],author_name:permission.auth.name||'Staff'}},{status:201,...noStore});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{await client.release();}
  });}catch(error){console.error('[Community cases] POST note error:',error.message);return NextResponse.json({success:false,error:'Could not save confidential case note'},{status:500,...noStore});}
}
