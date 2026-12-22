import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = new Set(['planned','completed','cancelled']);
const validDate = (value) => {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0,10) === value;
};

export async function GET(request, { params }) {
  const permission = await requirePermission(request, 'community_activities.view');
  if (permission instanceof NextResponse) return permission;
  const { id } = await params;
  if (!uuid.test(id)) return NextResponse.json({ success: false, error: 'Activity not found' }, { status: 404, ...noStore });
  return runWithOrganizationContext(permission.auth.organizationId, async () => {
    const result = await query(
      `SELECT a.*,p.name AS programme_name,x.name AS project_name,
              COUNT(DISTINCT ap.id)::integer AS participant_count,
              COUNT(DISTINCT ap.id) FILTER (WHERE ap.attendance_status='attended')::integer AS attended_count
         FROM public.community_activities a
         LEFT JOIN public.community_programmes p ON p.organization_id=a.organization_id AND p.id=a.programme_id
         LEFT JOIN public.community_projects x ON x.organization_id=a.organization_id AND x.id=a.project_id
         LEFT JOIN public.community_activity_participants ap ON ap.organization_id=a.organization_id AND ap.activity_id=a.id
        WHERE a.organization_id=$1 AND a.id=$2
          AND ($3::boolean OR a.created_by=$4 OR EXISTS (
            SELECT 1 FROM public.community_activity_participants visible
            JOIN public.community_beneficiaries b ON b.organization_id=visible.organization_id AND b.id=visible.beneficiary_id
             WHERE visible.organization_id=a.organization_id AND visible.activity_id=a.id
               AND (b.created_by=$4 OR b.assigned_officer_id=$4)
          ))
        GROUP BY a.id,p.name,x.name`,
      [permission.auth.organizationId,id,permission.dataScope==='GLOBAL',permission.auth.userId]
    );
    if (!result.rows[0]) return NextResponse.json({ success: false, error: 'Activity not found' }, { status: 404, ...noStore });
    return NextResponse.json({ success: true, data: result.rows[0] }, noStore);
  });
}

export async function PATCH(request, { params }) {
  const permission = await requirePermission(request, 'community_activities.update');
  if (permission instanceof NextResponse) return permission;
  const { id } = await params;
  if (!uuid.test(id)) return NextResponse.json({ success: false, error: 'Activity not found' }, { status: 404, ...noStore });
  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400, ...noStore }); }
  if (body.status !== undefined && !statuses.has(String(body.status))) return NextResponse.json({ success: false, error: 'Invalid activity status' }, { status: 400, ...noStore });
  if (body.scheduled_on !== undefined && !validDate(body.scheduled_on)) return NextResponse.json({ success: false, error: 'Enter a valid activity date' }, { status: 400, ...noStore });
  if (body.follow_up_on !== undefined && body.follow_up_on && !validDate(body.follow_up_on)) return NextResponse.json({ success: false, error: 'Enter a valid follow-up date' }, { status: 400, ...noStore });

  return runWithOrganizationContext(permission.auth.organizationId, async () => {
    const existing = await query(`SELECT * FROM public.community_activities WHERE organization_id=$1 AND id=$2`, [permission.auth.organizationId,id]);
    const old = existing.rows[0];
    if (!old || (permission.dataScope !== 'GLOBAL' && old.created_by !== permission.auth.userId)) {
      return NextResponse.json({ success: false, error: 'Activity not found' }, { status: 404, ...noStore });
    }
    const followUpRequired = body.follow_up_required === undefined ? old.follow_up_required : body.follow_up_required === true;
    const followUpOn = body.follow_up_on === undefined ? old.follow_up_on : (body.follow_up_on || null);
    if (followUpRequired && !followUpOn) return NextResponse.json({ success: false, error: 'Set a follow-up date when follow-up is required' }, { status: 400, ...noStore });
    const status = body.status === undefined ? old.status : String(body.status);
    const result = await query(
      `UPDATE public.community_activities
          SET title=$3,description=$4,scheduled_on=$5::date,starts_at=$6::time,ends_at=$7::time,
              location=$8,status=$9::text,outcome_summary=$10,follow_up_required=$11,follow_up_on=$12::date,
              completed_at=CASE WHEN $9::text='completed' THEN COALESCE(completed_at,NOW()) ELSE NULL END,
              updated_by=$13,updated_at=NOW()
        WHERE organization_id=$1 AND id=$2
        RETURNING *`,
      [permission.auth.organizationId,id,
        body.title === undefined ? old.title : String(body.title||'').trim(),
        body.description === undefined ? old.description : (String(body.description||'').trim()||null),
        body.scheduled_on === undefined ? old.scheduled_on : body.scheduled_on,
        body.starts_at === undefined ? old.starts_at : (body.starts_at||null),
        body.ends_at === undefined ? old.ends_at : (body.ends_at||null),
        body.location === undefined ? old.location : (String(body.location||'').trim()||null),
        status,
        body.outcome_summary === undefined ? old.outcome_summary : (String(body.outcome_summary||'').trim()||null),
        followUpRequired,followUpOn,permission.auth.userId]
    );
    await query(
      `INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id,details)
       VALUES($1,$2,'activity.update','activity',$3,jsonb_build_object('status',$4::text))`,
      [permission.auth.organizationId,permission.auth.userId,id,status]
    );
    return NextResponse.json({ success: true, data: result.rows[0] }, noStore);
  });
}
