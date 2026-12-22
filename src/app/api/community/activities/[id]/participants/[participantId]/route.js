import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const attendanceValues = new Set(['invited','attended','absent','excused']);

export async function PATCH(request, { params }) {
  const permission = await requirePermission(request, 'community_activities.participants_manage');
  if (permission instanceof NextResponse) return permission;
  const { id, participantId } = await params;
  if (!uuid.test(id) || !uuid.test(participantId)) return NextResponse.json({ success: false, error: 'Activity participant not found' }, { status: 404, ...noStore });
  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400, ...noStore }); }
  if (body.attendance_status !== undefined && !attendanceValues.has(String(body.attendance_status))) {
    return NextResponse.json({ success: false, error: 'Choose a valid attendance status' }, { status: 400, ...noStore });
  }
  const notes = body.participant_notes === undefined ? undefined : (String(body.participant_notes||'').trim()||null);
  if (notes && notes.length > 1200) return NextResponse.json({ success: false, error: 'Participant notes are too long' }, { status: 400, ...noStore });

  return runWithOrganizationContext(permission.auth.organizationId, async () => {
    const found = await query(
      `SELECT ap.id,ap.beneficiary_id,a.created_by AS activity_created_by,b.created_by,b.assigned_officer_id
         FROM public.community_activity_participants ap
         JOIN public.community_activities a ON a.organization_id=ap.organization_id AND a.id=ap.activity_id
         JOIN public.community_beneficiaries b ON b.organization_id=ap.organization_id AND b.id=ap.beneficiary_id
        WHERE ap.organization_id=$1 AND ap.activity_id=$2 AND ap.id=$3`,
      [permission.auth.organizationId,id,participantId]
    );
    const row = found.rows[0];
    const global = permission.dataScope === 'GLOBAL';
    if (!row || (!global && row.created_by !== permission.auth.userId && row.assigned_officer_id !== permission.auth.userId && row.activity_created_by !== permission.auth.userId)) {
      return NextResponse.json({ success: false, error: 'Activity participant not found' }, { status: 404, ...noStore });
    }
    const result = await query(
      `UPDATE public.community_activity_participants
          SET attendance_status=COALESCE($4,attendance_status),participant_notes=COALESCE($5,participant_notes),updated_at=NOW()
        WHERE organization_id=$1 AND activity_id=$2 AND id=$3
        RETURNING id,beneficiary_id,attendance_status,participant_notes,recorded_at`,
      [permission.auth.organizationId,id,participantId,body.attendance_status||null,notes===undefined?null:notes]
    );
    await query(
      `INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id,details)
       VALUES($1,$2,'activity.attendance_update','beneficiary',$3,jsonb_build_object('activity_id',$4::uuid,'attendance_status',$5::text))`,
      [permission.auth.organizationId,permission.auth.userId,row.beneficiary_id,id,result.rows[0].attendance_status]
    );
    return NextResponse.json({ success: true, data: result.rows[0] }, noStore);
  });
}
