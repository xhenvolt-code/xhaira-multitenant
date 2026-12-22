import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const types = new Set(['child_protection','education','health','livelihood','housing','safeguarding','other']);
const priorities = new Set(['low','normal','high','urgent']);
const validDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === value;
};

export async function GET(request) {
  const permission = await requirePermission(request, 'community_cases.view');
  if (permission instanceof NextResponse) return permission;
  const { auth, dataScope } = permission;
  const params = new URL(request.url).searchParams;
  const search = String(params.get('search') || '').trim().slice(0,120);
  const status = String(params.get('status') || '').trim();
  const beneficiaryId = String(params.get('beneficiaryId') || '').trim();
  if (beneficiaryId && !uuid.test(beneficiaryId)) return NextResponse.json({ success:false,error:'Invalid beneficiary' }, { status:400,...noStore });
  if (status && !['open','on_hold','closed'].includes(status)) return NextResponse.json({ success:false,error:'Invalid case status' }, { status:400,...noStore });
  try {
    return await runWithOrganizationContext(auth.organizationId, async () => {
      const result = await query(
        `SELECT c.id,c.case_number,c.beneficiary_id,c.title,c.case_type,c.priority,c.status,
                c.opened_on,c.next_review_on,c.assigned_to_user_id,c.opened_by_user_id,
                c.closure_summary,c.closed_at,c.created_at,c.updated_at,
                b.beneficiary_number,b.first_name,b.middle_name,b.last_name,b.status AS beneficiary_status,
                assignee.name AS assigned_to_name,
                opener.name AS opened_by_name
           FROM public.community_cases c
           JOIN public.community_beneficiaries b ON b.organization_id=c.organization_id AND b.id=c.beneficiary_id
           LEFT JOIN public.users assignee ON assignee.organization_id=c.organization_id AND assignee.id=c.assigned_to_user_id
           LEFT JOIN public.users opener ON opener.organization_id=c.organization_id AND opener.id=c.opened_by_user_id
          WHERE c.organization_id=$1
            AND ($2::boolean OR c.opened_by_user_id=$3 OR c.assigned_to_user_id=$3)
            AND ($4::text='' OR c.status=$4)
            AND ($5::uuid IS NULL OR c.beneficiary_id=$5)
            AND ($6::text='' OR c.case_number ILIKE $6 OR c.title ILIKE $6
              OR b.beneficiary_number ILIKE $6 OR b.first_name ILIKE $6 OR b.last_name ILIKE $6)
          ORDER BY CASE c.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                   c.next_review_on NULLS LAST,c.opened_on DESC`,
        [auth.organizationId,dataScope==='GLOBAL',auth.userId,status,beneficiaryId||null,search?`%${search}%`:'']
      );
      return NextResponse.json({success:true,data:result.rows},noStore);
    });
  } catch (error) {
    console.error('[Community cases] GET error:',error.message);
    return NextResponse.json({success:false,error:'Could not load cases. Confirm migration 999 has been applied.'},{status:500,...noStore});
  }
}

export async function POST(request) {
  const permission = await requirePermission(request,'community_cases.create');
  if (permission instanceof NextResponse) return permission;
  let body;
  try { body=await request.json(); } catch { return NextResponse.json({success:false,error:'Invalid request body'},{status:400,...noStore}); }
  const org=permission.auth.organizationId;
  const beneficiaryId=String(body.beneficiary_id||'');
  const title=String(body.title||'').trim();
  const type=String(body.case_type||'other');
  const priority=String(body.priority||'normal');
  const openedOn=String(body.opened_on||new Date().toISOString().slice(0,10));
  const reviewOn=String(body.next_review_on||'')||null;
  const assignedTo=String(body.assigned_to_user_id||'')||null;
  if (!uuid.test(beneficiaryId)) return NextResponse.json({success:false,error:'Select a valid beneficiary'},{status:400,...noStore});
  if (!title||title.length>180) return NextResponse.json({success:false,error:'Case title is required and must be under 180 characters'},{status:400,...noStore});
  if (!types.has(type)||!priorities.has(priority)) return NextResponse.json({success:false,error:'Choose a valid case type and priority'},{status:400,...noStore});
  if (!validDate(openedOn)||(reviewOn&&!validDate(reviewOn))||(reviewOn&&reviewOn<openedOn)) return NextResponse.json({success:false,error:'Enter valid dates; review date must not precede the opening date'},{status:400,...noStore});
  if (assignedTo&&!uuid.test(assignedTo)) return NextResponse.json({success:false,error:'Select a valid case officer'},{status:400,...noStore});
  try {
    return await runWithOrganizationContext(org,async()=>{
      const beneficiary=await query(`SELECT id FROM public.community_beneficiaries WHERE organization_id=$1 AND id=$2 AND archived_at IS NULL`,[org,beneficiaryId]);
      if (!beneficiary.rows[0]) return NextResponse.json({success:false,error:'Beneficiary not found'},{status:404,...noStore});
      if (assignedTo) {
        const officer=await query(`SELECT id FROM public.users WHERE organization_id=$1 AND id=$2 AND COALESCE(is_active,TRUE)`,[org,assignedTo]);
        if (!officer.rows[0]) return NextResponse.json({success:false,error:'Case officer is unavailable'},{status:400,...noStore});
      }
      const id=randomUUID();
      const number=`CASE-${randomUUID().replaceAll('-','').slice(0,10).toUpperCase()}`;
      const client=await getPool().connect();
      try {
        await client.query('BEGIN');
        const saved=await client.query(`INSERT INTO public.community_cases
          (organization_id,id,case_number,beneficiary_id,title,case_type,priority,opened_on,next_review_on,assigned_to_user_id,opened_by_user_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8::date,$9::date,$10,$11) RETURNING *`,
        [org,id,number,beneficiaryId,title,type,priority,openedOn,reviewOn,assignedTo,permission.auth.userId]);
        await client.query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id,details)
          VALUES($1,$2,'case.open','case',$3,jsonb_build_object('case_number',$4::text))`,[org,permission.auth.userId,id,number]);
        await client.query('COMMIT');
        return NextResponse.json({success:true,data:saved.rows[0]},{status:201,...noStore});
      } catch (error) { await client.query('ROLLBACK').catch(()=>{}); throw error; }
      finally { await client.release(); }
    });
  } catch(error) {
    console.error('[Community cases] POST error:',error.message);
    return NextResponse.json({success:false,error:'Could not open case'},{status:500,...noStore});
  }
}
