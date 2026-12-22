import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const methods = new Set(['cash', 'mobile_money', 'bank', 'goods', 'service', 'voucher', 'other']);

export async function GET(request, { params }) {
  const permission = await requirePermission(request, 'community_assistance.view');
  if (permission instanceof NextResponse) return permission;
  const { id } = await params;
  if (!uuid.test(id)) return NextResponse.json({ success: false, error: 'Assistance record not found' }, { status: 404, ...noStore });
  try {
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      const parent = await query(
        `SELECT b.created_by,b.assigned_officer_id
           FROM public.community_assistance a
           JOIN public.community_beneficiaries b ON b.organization_id=a.organization_id AND b.id=a.beneficiary_id
          WHERE a.organization_id=$1 AND a.id=$2`,
        [permission.auth.organizationId, id]
      );
      const record = parent.rows[0];
      if (!record || (permission.dataScope !== 'GLOBAL' && record.created_by !== permission.auth.userId && record.assigned_officer_id !== permission.auth.userId)) {
        return NextResponse.json({ success: false, error: 'Assistance record not found' }, { status: 404, ...noStore });
      }
      const result = await query(
        `SELECT id,amount,delivered_at,delivery_method,recipient_name,external_reference,notes,delivered_by
           FROM public.community_assistance_disbursements
          WHERE organization_id=$1 AND assistance_id=$2
          ORDER BY delivered_at DESC,created_at DESC`,
        [permission.auth.organizationId, id]
      );
      return NextResponse.json({ success: true, data: result.rows }, noStore);
    });
  } catch (error) {
    console.error('[Community assistance disbursements] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load delivery history' }, { status: 500, ...noStore });
  }
}

export async function POST(request, { params }) {
  const permission = await requirePermission(request, 'community_assistance.disburse');
  if (permission instanceof NextResponse) return permission;
  const { id } = await params;
  if (!uuid.test(id)) return NextResponse.json({ success: false, error: 'Assistance record not found' }, { status: 404, ...noStore });
  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400, ...noStore }); }
  const amountText = String(body.amount ?? '').trim();
  const amount = Number(amountText);
  const method = String(body.delivery_method || 'other');
  const recipient = String(body.recipient_name || '').trim() || null;
  const reference = String(body.external_reference || '').trim() || null;
  const notes = String(body.notes || '').trim() || null;
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(amountText) || !Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ success: false, error: 'Enter a positive delivery amount with up to two decimal places' }, { status: 400, ...noStore });
  }
  if (!methods.has(method)) return NextResponse.json({ success: false, error: 'Choose a valid delivery method' }, { status: 400, ...noStore });
  if ((recipient && recipient.length > 180) || (reference && reference.length > 120) || (notes && notes.length > 2000)) {
    return NextResponse.json({ success: false, error: 'Delivery details exceed the allowed length' }, { status: 400, ...noStore });
  }

  let client;
  try {
    return await runWithOrganizationContext(permission.auth.organizationId, async () => {
      client = await getPool().connect();
      await client.query('BEGIN');
      const found = await client.query(
        `SELECT a.id,a.beneficiary_id,a.assistance_number,a.approved_amount,a.currency,a.status,
                b.created_by,b.assigned_officer_id
           FROM public.community_assistance a
           JOIN public.community_beneficiaries b ON b.organization_id=a.organization_id AND b.id=a.beneficiary_id
          WHERE a.organization_id=$1 AND a.id=$2
          FOR UPDATE OF a`,
        [permission.auth.organizationId, id]
      );
      const assistance = found.rows[0];
      if (!assistance || (permission.dataScope !== 'GLOBAL' && assistance.created_by !== permission.auth.userId && assistance.assigned_officer_id !== permission.auth.userId)) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Assistance record not found' }, { status: 404, ...noStore });
      }
      if (!['approved', 'partially_disbursed'].includes(assistance.status) || assistance.approved_amount == null) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Only approved assistance can be delivered' }, { status: 409, ...noStore });
      }
      const total = await client.query(
        `SELECT COALESCE(SUM(amount),0) AS delivered
           FROM public.community_assistance_disbursements
          WHERE organization_id=$1 AND assistance_id=$2`,
        [permission.auth.organizationId, id]
      );
      const deliveredBefore = Number(total.rows[0].delivered);
      const approved = Number(assistance.approved_amount);
      if (amount > approved - deliveredBefore + 0.000001) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Delivery cannot exceed the remaining approved amount' }, { status: 400, ...noStore });
      }

      const inserted = await client.query(
        `INSERT INTO public.community_assistance_disbursements
           (organization_id,assistance_id,amount,delivery_method,recipient_name,external_reference,notes,delivered_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING id,amount,delivered_at,delivery_method,recipient_name,external_reference,notes`,
        [permission.auth.organizationId, id, amount, method, recipient, reference, notes, permission.auth.userId]
      );
      const totalAfter = deliveredBefore + amount;
      const newStatus = totalAfter >= approved - 0.000001 ? 'disbursed' : 'partially_disbursed';
      await client.query(
        `UPDATE public.community_assistance SET status=$3,updated_at=NOW() WHERE organization_id=$1 AND id=$2`,
        [permission.auth.organizationId, id, newStatus]
      );
      await client.query(
        `INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id,details)
         VALUES($1,$2,'assistance.disbursement','beneficiary',$3,jsonb_build_object('assistance_id',$4::uuid,'disbursement_id',$5::uuid,'amount',$6::numeric,'status',$7::text))`,
        [permission.auth.organizationId, permission.auth.userId, assistance.beneficiary_id, id, inserted.rows[0].id, amount, newStatus]
      );
      await client.query('COMMIT');
      return NextResponse.json({ success: true, data: inserted.rows[0], status: newStatus }, { status: 201, ...noStore });
    });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('[Community assistance disbursements] POST error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not record assistance delivery' }, { status: 500, ...noStore });
  } finally {
    if (client) await client.release();
  }
}
