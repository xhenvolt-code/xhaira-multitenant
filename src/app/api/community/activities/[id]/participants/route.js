import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const attendanceValues = new Set(['invited','attended','absent','excused']);

async function visibleActivity(organizationId, id, userId, global) {
  const result = await query(
    `SELECT a.id,a.created_by FROM public.community_activities a
      WHERE a.organization_id=$1 AND a.id=$2
        AND ($3::boolean OR a.created_by=$4 OR EXISTS (
          SELECT 1 FROM public.community_activity_participants ap
          JOIN public.community_beneficiaries b ON b.organization_id=ap.organization_id AND b.id=ap.beneficiary_id
          WHERE ap.organization_id=a.organization_id AND ap.activity_id=a.id
            AND (b.created_by=$4 OR b.assigned_officer_id=$4)
        ))`,
    [organizationId,id,global,userId]
  );
  return result.rows[0] || null;
}

export async function GET(request, { params }) {
  const permission = await requirePermission(request, 'community_activities.view');
  if (permission instanceof NextResponse) return permission;
  const { id } = await params;
  if (!uuid.test(id)) return NextResponse.json({ success: false, error: 'Activity not found' }, { status: 404, ...noStore });
  return runWithOrganizationContext(permission.auth.organizationId, async () => {
    if (!await visibleActivity(permission.auth.organizationId,id,permission.auth.userId,permission.dataScope==='GLOBAL')) {
      return NextResponse.json({ success: false, error: 'Activity not found' }, { status: 404, ...noStore });
    }
    const result = await query(
      `SELECT ap.id,ap.beneficiary_id,ap.attendance_status,ap.participant_notes,ap.recorded_at,
              b.beneficiary_number,b.first_name,b.middle_name,b.last_name,b.phone
         FROM public.community_activity_participants ap
         JOIN public.community_beneficiaries b ON b.organization_id=ap.organization_id AND b.id=ap.beneficiary_id
        WHERE ap.organization_id=$1 AND ap.activity_id=$2
          AND ($3::boolean OR b.created_by=$4 OR b.assigned_officer_id=$4)
        ORDER BY b.last_name NULLS LAST,b.first_name,b.beneficiary_number`,
      [permission.auth.organizationId,id,permission.dataScope==='GLOBAL',permission.auth.userId]
    );
    return NextResponse.json({ success: true, data: result.rows }, noStore);
  });
}

export async function POST(request, { params }) {
  const permission = await requirePermission(request, 'community_activities.participants_manage');
  if (permission instanceof NextResponse) return permission;
  const { id } = await params;
  if (!uuid.test(id)) return NextResponse.json({ success: false, error: 'Activity not found' }, { status: 404, ...noStore });
  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400, ...noStore }); }
  const beneficiaryId = String(body.beneficiary_id || '');
  const attendance = String(body.attendance_status || 'invited');
  const notes = String(body.participant_notes || '').trim() || null;
  if (!uuid.test(beneficiaryId)) return NextResponse.json({ success: false, error: 'Select a beneficiary' }, { status: 400, ...noStore });
  if (!attendanceValues.has(attendance)) return NextResponse.json({ success: false, error: 'Choose a valid attendance status' }, { status: 400, ...noStore });
  if (notes && notes.length > 1200) return NextResponse.json({ success: false, error: 'Participant notes are too long' }, { status: 400, ...noStore });

  try {
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const activity = await visibleActivity(permission.auth.organizationId,id,permission.auth.userId,permission.dataScope==='GLOBAL');
      const beneficiary = await query(
        `SELECT id FROM public.community_beneficiaries
          WHERE organization_id=$1 AND id=$2 AND archived_at IS NULL
            AND ($3::boolean OR created_by=$4 OR assigned_officer_id=$4)`,
        [permission.auth.organizationId,beneficiaryId,permission.dataScope==='GLOBAL',permission.auth.userId]
      );
      if (!activity || !beneficiary.rows[0]) return NextResponse.json({ success: false, error: 'Activity or beneficiary not found' }, { status: 404, ...noStore });
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const inserted = await client.query(
          `INSERT INTO public.community_activity_participants
             (organization_id,activity_id,beneficiary_id,attendance_status,participant_notes,recorded_by)
           VALUES($1,$2,$3,$4,$5,$6)
           RETURNING id,beneficiary_id,attendance_status,participant_notes,recorded_at`,
          [permission.auth.organizationId,id,beneficiaryId,attendance,notes,permission.auth.userId]
        );
        await client.query(
          `INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id,details)
           VALUES($1,$2,'activity.participant_added','beneficiary',$3,jsonb_build_object('activity_id',$4::uuid,'attendance_status',$5::text))`,
          [permission.auth.organizationId,permission.auth.userId,beneficiaryId,id,attendance]
        );
        await client.query('COMMIT');
        return NextResponse.json({ success: true, data: inserted.rows[0] }, { status: 201, ...noStore });
      } catch (error) {
        await client.query('ROLLBACK').catch(()=>{});
        if (error.code === '23505') return NextResponse.json({ success: false, error: 'This beneficiary is already on the activity register' }, { status: 409, ...noStore });
        throw error;
      } finally { await client.release(); }
    });
  } catch (error) {
    console.error('[Community activity participants] POST error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not add beneficiary to activity' }, { status: 500, ...noStore });
  }
}
