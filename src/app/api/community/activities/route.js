import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const types = new Set(['home_visit','outreach','training','service','follow_up','meeting','other']);
const statuses = new Set(['planned','completed','cancelled']);
const validDate = (value) => {
  if (!value) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0,10) === value;
};

export async function GET(request) {
  const permission = await requirePermission(request, 'community_activities.view');
  if (permission instanceof NextResponse) return permission;
  const { auth, dataScope } = permission;
  const search = new URL(request.url).searchParams;
  const beneficiaryId = String(search.get('beneficiaryId') || '');
  const status = String(search.get('status') || '');
  const type = String(search.get('type') || '');
  if (beneficiaryId && !uuid.test(beneficiaryId)) return NextResponse.json({ success: false, error: 'Invalid beneficiary' }, { status: 400, ...noStore });
  if (status && !statuses.has(status)) return NextResponse.json({ success: false, error: 'Invalid activity status' }, { status: 400, ...noStore });
  if (type && !types.has(type)) return NextResponse.json({ success: false, error: 'Invalid activity type' }, { status: 400, ...noStore });

  try {
    return await runWithOrganizationContext(auth.organizationId, async () => {
      const result = await query(
        `SELECT a.id,a.activity_number,a.programme_id,a.project_id,a.title,a.activity_type,
                a.description,a.scheduled_on,a.starts_at,a.ends_at,a.location,a.status,
                a.outcome_summary,a.follow_up_required,a.follow_up_on,a.created_by,a.created_at,
                p.name AS programme_name,x.name AS project_name,
                COUNT(DISTINCT ap.id)::integer AS participant_count,
                COUNT(DISTINCT ap.id) FILTER (WHERE ap.attendance_status='attended')::integer AS attended_count
           FROM public.community_activities a
           LEFT JOIN public.community_programmes p ON p.organization_id=a.organization_id AND p.id=a.programme_id
           LEFT JOIN public.community_projects x ON x.organization_id=a.organization_id AND x.id=a.project_id
           LEFT JOIN public.community_activity_participants ap ON ap.organization_id=a.organization_id AND ap.activity_id=a.id
          WHERE a.organization_id=$1
            AND ($2::boolean OR a.created_by=$3 OR EXISTS (
              SELECT 1 FROM public.community_activity_participants visible
              JOIN public.community_beneficiaries b ON b.organization_id=visible.organization_id AND b.id=visible.beneficiary_id
               WHERE visible.organization_id=a.organization_id AND visible.activity_id=a.id
                 AND (b.created_by=$3 OR b.assigned_officer_id=$3)
            ))
            AND ($4::uuid IS NULL OR EXISTS (
              SELECT 1 FROM public.community_activity_participants selected
               WHERE selected.organization_id=a.organization_id AND selected.activity_id=a.id AND selected.beneficiary_id=$4
            ))
            AND ($5::text='' OR a.status=$5)
            AND ($6::text='' OR a.activity_type=$6)
          GROUP BY a.id,p.name,x.name
          ORDER BY a.scheduled_on DESC,a.created_at DESC`,
        [auth.organizationId,dataScope==='GLOBAL',auth.userId,beneficiaryId||null,status,type]
      );
      return NextResponse.json({ success: true, data: result.rows }, noStore);
    });
  } catch (error) {
    console.error('[Community activities] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load activities. Confirm migration 998 has been applied.' }, { status: 500, ...noStore });
  }
}

export async function POST(request) {
  const permission = await requirePermission(request, 'community_activities.create');
  if (permission instanceof NextResponse) return permission;
  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400, ...noStore }); }

  const title = String(body.title || '').trim();
  const type = String(body.activity_type || 'other');
  const scheduledOn = String(body.scheduled_on || '');
  const programmeId = String(body.programme_id || '');
  const projectId = String(body.project_id || '');
  const startsAt = String(body.starts_at || '') || null;
  const endsAt = String(body.ends_at || '') || null;
  const status = String(body.status || 'planned');
  const followUpRequired = body.follow_up_required === true;
  const followUpOn = String(body.follow_up_on || '') || null;
  if (!title || title.length > 180) return NextResponse.json({ success: false, error: 'Activity title is required and must be under 180 characters' }, { status: 400, ...noStore });
  if (!types.has(type) || !statuses.has(status)) return NextResponse.json({ success: false, error: 'Choose a valid activity type and status' }, { status: 400, ...noStore });
  if (!validDate(scheduledOn) || (followUpOn && !validDate(followUpOn))) return NextResponse.json({ success: false, error: 'Enter valid activity dates' }, { status: 400, ...noStore });
  if (followUpRequired && !followUpOn) return NextResponse.json({ success: false, error: 'Set a follow-up date when follow-up is required' }, { status: 400, ...noStore });
  if ((programmeId && !uuid.test(programmeId)) || (projectId && !uuid.test(projectId))) return NextResponse.json({ success: false, error: 'Choose a valid programme or project' }, { status: 400, ...noStore });
  if (startsAt && !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(startsAt)) return NextResponse.json({ success: false, error: 'Enter a valid start time' }, { status: 400, ...noStore });
  if (endsAt && !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(endsAt)) return NextResponse.json({ success: false, error: 'Enter a valid end time' }, { status: 400, ...noStore });
  if (startsAt && endsAt && endsAt < startsAt) return NextResponse.json({ success: false, error: 'End time must be on or after start time' }, { status: 400, ...noStore });

  try {
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      if (programmeId) {
        const row = await query(`SELECT id FROM public.community_programmes WHERE organization_id=$1 AND id=$2 AND archived_at IS NULL`, [permission.auth.organizationId,programmeId]);
        if (!row.rows[0]) return NextResponse.json({ success: false, error: 'Programme not found' }, { status: 404, ...noStore });
      }
      if (projectId) {
        const row = await query(`SELECT id FROM public.community_projects WHERE organization_id=$1 AND id=$2 AND archived_at IS NULL`, [permission.auth.organizationId,projectId]);
        if (!row.rows[0]) return NextResponse.json({ success: false, error: 'Project not found' }, { status: 404, ...noStore });
      }
      const id = randomUUID();
      const number = `ACT-${randomUUID().replaceAll('-','').slice(0,10).toUpperCase()}`;
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const saved = await client.query(
          `INSERT INTO public.community_activities
             (organization_id,id,activity_number,programme_id,project_id,title,activity_type,
              description,scheduled_on,starts_at,ends_at,location,status,follow_up_required,
              follow_up_on,created_by,updated_by,completed_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10::time,$11::time,$12,$13::text,$14,$15::date,$16,$16,
                  CASE WHEN $13::text='completed' THEN NOW() ELSE NULL END)
           RETURNING *`,
          [permission.auth.organizationId,id,number,programmeId||null,projectId||null,title,type,
            String(body.description||'').trim()||null,scheduledOn,startsAt,endsAt,String(body.location||'').trim()||null,
            status,followUpRequired,followUpOn,permission.auth.userId]
        );
        await client.query(
          `INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id,details)
           VALUES($1,$2,'activity.create','activity',$3,jsonb_build_object('activity_number',$4::text,'activity_type',$5::text))`,
          [permission.auth.organizationId,permission.auth.userId,id,number,type]
        );
        await client.query('COMMIT');
        return NextResponse.json({ success: true, data: saved.rows[0] }, { status: 201, ...noStore });
      } catch (error) {
        await client.query('ROLLBACK').catch(()=>{});
        throw error;
      } finally { await client.release(); }
    });
  } catch (error) {
    console.error('[Community activities] POST error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not create activity' }, { status: 500, ...noStore });
  }
}
