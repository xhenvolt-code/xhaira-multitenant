import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function PATCH(request, { params }) {
  const permission = await requirePermission(request, 'community_assistance.approve');
  if (permission instanceof NextResponse) return permission;
  const { id } = await params;
  if (!uuid.test(id)) return NextResponse.json({ success: false, error: 'Assistance record not found' }, { status: 404, ...noStore });

  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400, ...noStore }); }
  const decision = String(body.decision || '');
  const notes = String(body.decision_notes || '').trim() || null;
  const approvedAmount = body.approved_amount === '' || body.approved_amount == null ? null : Number(body.approved_amount);
  if (!['approved', 'rejected'].includes(decision)) return NextResponse.json({ success: false, error: 'Choose approve or reject' }, { status: 400, ...noStore });
  if (notes && notes.length > 2000) return NextResponse.json({ success: false, error: 'Decision notes are too long' }, { status: 400, ...noStore });
  if (decision === 'approved' && (!Number.isFinite(approvedAmount) || approvedAmount <= 0)) {
    return NextResponse.json({ success: false, error: 'Approved amount must be greater than zero' }, { status: 400, ...noStore });
  }
  if (decision === 'rejected' && !notes) return NextResponse.json({ success: false, error: 'Add a reason when rejecting a request' }, { status: 400, ...noStore });

  let client;
  try {
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      client = await getPool().connect();
      await client.query('BEGIN');
      const found = await client.query(
        `SELECT a.id,a.beneficiary_id,a.requested_amount,a.status,b.created_by,b.assigned_officer_id
           FROM public.community_assistance a
           JOIN public.community_beneficiaries b
             ON b.organization_id=a.organization_id AND b.id=a.beneficiary_id
          WHERE a.organization_id=$1 AND a.id=$2
          FOR UPDATE OF a`,
        [permission.auth.organizationId, id]
      );
      const record = found.rows[0];
      if (!record || (permission.dataScope !== 'GLOBAL' && record.created_by !== permission.auth.userId && record.assigned_officer_id !== permission.auth.userId)) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Assistance record not found' }, { status: 404, ...noStore });
      }
      if (!['requested', 'under_review'].includes(record.status)) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'This request has already been decided' }, { status: 409, ...noStore });
      }
      if (decision === 'approved' && approvedAmount > Number(record.requested_amount)) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Approved amount cannot exceed the requested amount' }, { status: 400, ...noStore });
      }

      const result = await client.query(
        `UPDATE public.community_assistance
            SET status=$3,approved_amount=$4,decided_by=$5,decided_at=NOW(),
                decision_notes=$6,updated_at=NOW()
          WHERE organization_id=$1 AND id=$2
          RETURNING id,assistance_number,status,requested_amount,approved_amount,currency,decided_at,decision_notes`,
        [permission.auth.organizationId, id, decision, decision === 'approved' ? approvedAmount : null, permission.auth.userId, notes]
      );
      await client.query(
        `INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id,details)
         VALUES($1,$2,$3,'beneficiary',$4,jsonb_build_object('assistance_id',$5::uuid,'approved_amount',$6::numeric,'decision_notes',$7::text))`,
        [permission.auth.organizationId, permission.auth.userId, `assistance.${decision}`, record.beneficiary_id, id, decision === 'approved' ? approvedAmount : null, notes]
      );
      await client.query('COMMIT');
      return NextResponse.json({ success: true, data: result.rows[0] }, noStore);
    });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('[Community assistance] PATCH error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not save assistance decision' }, { status: 500, ...noStore });
  } finally {
    if (client) await client.release();
  }
}
