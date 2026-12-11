import { NextResponse } from 'next/server';
import { getPool } from '@/lib/db.js';
import { requirePermission } from '@/lib/permissions.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore={headers:{'Cache-Control':'private, no-store'}};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validDate=(value)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||'')))return false;const date=new Date(`${value}T00:00:00.000Z`);return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;};

export async function PATCH(request,{params}){
  const permission=await requirePermission(request,'community_referrals.update');if(permission instanceof NextResponse)return permission;
  const {id}=await params;if(!uuid.test(id))return NextResponse.json({success:false,error:'Invalid referral'},{status:400,...noStore});
  let body;try{body=await request.json();}catch{return NextResponse.json({success:false,error:'Invalid request body'},{status:400,...noStore});}
  const values=[permission.auth.organizationId,id];const fields=[];const add=(column,value,cast='')=>{values.push(value);fields.push(`${column}=$${values.length}${cast}`);};
  if(Object.hasOwn(body,'status')){if(!['pending','accepted','in_service','completed','declined','cancelled'].includes(body.status))return NextResponse.json({success:false,error:'Invalid referral status'},{status:400,...noStore});add('status',body.status);}
  if(Object.hasOwn(body,'follow_up_on')){const value=String(body.follow_up_on||'')||null;if(value&&!validDate(value))return NextResponse.json({success:false,error:'Invalid follow-up date'},{status:400,...noStore});add('follow_up_on',value,'::date');}
  if(Object.hasOwn(body,'outcome_summary')){const value=String(body.outcome_summary||'').trim()||null;if(value&&value.length>4000)return NextResponse.json({success:false,error:'Outcome summary must be under 4,000 characters'},{status:400,...noStore});add('outcome_summary',value);}
  if(Object.hasOwn(body,'receiving_contact')){const value=String(body.receiving_contact||'').trim()||null;if(value&&value.length>180)return NextResponse.json({success:false,error:'Contact name is too long'},{status:400,...noStore});add('receiving_contact',value);}
  if(Object.hasOwn(body,'contact_phone')){const value=String(body.contact_phone||'').trim()||null;if(value&&value.length>40)return NextResponse.json({success:false,error:'Contact phone is too long'},{status:400,...noStore});add('contact_phone',value);}
  if(!fields.length)return NextResponse.json({success:false,error:'No referral updates provided'},{status:400,...noStore});
  try{return await runWithOrganizationContext(permission.auth.organizationId,async()=>{
    const client=await getPool().connect();try{await client.query('BEGIN');
      const existing=await client.query(`SELECT r.referred_on::text AS referred_on,b.created_by,b.assigned_officer_id FROM public.community_referrals r JOIN public.community_beneficiaries b ON b.organization_id=r.organization_id AND b.id=r.beneficiary_id WHERE r.organization_id=$1 AND r.id=$2 FOR UPDATE OF r`,[permission.auth.organizationId,id]);
      const record=existing.rows[0];if(!record||(permission.dataScope!=='GLOBAL'&&record.created_by!==permission.auth.userId&&record.assigned_officer_id!==permission.auth.userId)){await client.query('ROLLBACK');return NextResponse.json({success:false,error:'Referral not found'},{status:404,...noStore});}
      if(Object.hasOwn(body,'follow_up_on')&&body.follow_up_on&&String(body.follow_up_on)<record.referred_on){await client.query('ROLLBACK');return NextResponse.json({success:false,error:'Follow-up cannot precede the referral date'},{status:400,...noStore});}
      values.push(permission.auth.userId);fields.push(`updated_by=$${values.length}`);
      const result=await client.query(`UPDATE public.community_referrals SET ${fields.join(',')},updated_at=NOW() WHERE organization_id=$1 AND id=$2 RETURNING *`,values);
      await client.query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id) VALUES($1,$2,'referral.update','referral',$3)`,[permission.auth.organizationId,permission.auth.userId,id]);
      await client.query('COMMIT');return NextResponse.json({success:true,data:result.rows[0]},noStore);
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{await client.release();}
  });}catch(error){console.error('[Community referrals] PATCH error:',error.message);return NextResponse.json({success:false,error:'Could not update referral'},{status:500,...noStore});}
}
