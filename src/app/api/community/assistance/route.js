import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = new Set(['requested', 'under_review', 'approved', 'partially_disbursed', 'disbursed', 'rejected', 'cancelled']);

export async function GET(request) {
  const permission = await requirePermission(request, 'community_assistance.view');
  if (permission instanceof NextResponse) return permission;
  const { auth, dataScope } = permission;
  const search = new URL(request.url).searchParams;
  const beneficiaryId = String(search.get('beneficiaryId') || '');
  const status = String(search.get('status') || '');
  if (beneficiaryId && !uuid.test(beneficiaryId)) return NextResponse.json({ success: false, error: 'Invalid beneficiary' }, { status: 400, ...noStore });
  if (status && !statuses.has(status)) return NextResponse.json({ success: false, error: 'Invalid assistance status' }, { status: 400, ...noStore });

  try {
    return await runWithOrganizationContext(auth.organizationId, async () => {
      const result = await query(
        `SELECT a.id,a.assistance_number,a.beneficiary_id,a.programme_id,a.project_id,
                a.title,a.assistance_type,a.description,a.requested_amount,a.approved_amount,
                a.currency,a.status,a.requested_on,a.decided_at,a.decision_notes,a.created_at,
                b.beneficiary_number,b.first_name,b.middle_name,b.last_name,
                p.name AS programme_name,x.name AS project_name,
                COALESCE(d.delivered_amount,0) AS delivered_amount,
                CASE WHEN a.approved_amount IS NULL THEN NULL
                     ELSE GREATEST(a.approved_amount-COALESCE(d.delivered_amount,0),0) END AS outstanding_amount,
                COALESCE(d.disbursement_count,0) AS disbursement_count
           FROM public.community_assistance a
           JOIN public.community_beneficiaries b
             ON b.organization_id=a.organization_id AND b.id=a.beneficiary_id
           LEFT JOIN public.community_programmes p
             ON p.organization_id=a.organization_id AND p.id=a.programme_id
           LEFT JOIN public.community_projects x
             ON x.organization_id=a.organization_id AND x.id=a.project_id
           LEFT JOIN LATERAL (
             SELECT SUM(ad.amount) AS delivered_amount,COUNT(*)::integer AS disbursement_count
               FROM public.community_assistance_disbursements ad
              WHERE ad.organization_id=a.organization_id AND ad.assistance_id=a.id
           ) d ON TRUE
          WHERE a.organization_id=$1
            AND ($2::boolean OR b.created_by=$3 OR b.assigned_officer_id=$3)
            AND ($4::uuid IS NULL OR a.beneficiary_id=$4)
            AND ($5::text='' OR a.status=$5)
          ORDER BY a.requested_on DESC,a.created_at DESC`,
        [auth.organizationId, dataScope === 'GLOBAL', auth.userId, beneficiaryId || null, status]
      );
      return NextResponse.json({ success: true, data: result.rows }, noStore);
    });
  } catch (error) {
    console.error('[Community assistance] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load assistance records' }, { status: 500, ...noStore });
  }
}

export async function POST(request) {
  const permission = await requirePermission(request, 'community_assistance.create');
  if (permission instanceof NextResponse) return permission;
  const { auth, dataScope } = permission;
  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400, ...noStore }); }

  const beneficiaryId = String(body.beneficiary_id || '');
  const programmeId = String(body.programme_id || '');
  const projectId = String(body.project_id || '');
  const title = String(body.title || '').trim();
  const type = String(body.assistance_type || 'cash');
  const amount = Number(body.requested_amount);
  const currency = String(body.currency || 'UGX').trim().toUpperCase();
  if (!uuid.test(beneficiaryId) || (programmeId && !uuid.test(programmeId)) || (projectId && !uuid.test(projectId))) {
    return NextResponse.json({ success: false, error: 'Choose a valid beneficiary, programme and project' }, { status: 400, ...noStore });
  }
  if (!title || title.length > 180) return NextResponse.json({ success: false, error: 'Assistance title is required (maximum 180 characters)' }, { status: 400, ...noStore });
  if (!['cash', 'goods', 'service'].includes(type)) return NextResponse.json({ success: false, error: 'Choose cash, goods or service assistance' }, { status: 400, ...noStore });
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000_000) return NextResponse.json({ success: false, error: 'Requested amount must be greater than zero' }, { status: 400, ...noStore });
  if (!/^[A-Z]{3}$/.test(currency)) return NextResponse.json({ success: false, error: 'Currency must be a three-letter code' }, { status: 400, ...noStore });

  try {
    return await runWithOrganizationContext(auth.organizationId, async () => {
      const beneficiary = await query(
        `SELECT id FROM public.community_beneficiaries
          WHERE organization_id=$1 AND id=$2 AND archived_at IS NULL
            AND ($3::boolean OR created_by=$4 OR assigned_officer_id=$4)`,
        [auth.organizationId, beneficiaryId, dataScope === 'GLOBAL', auth.userId]
      );
      if (!beneficiary.rows[0]) return NextResponse.json({ success: false, error: 'Beneficiary not found or outside your data scope' }, { status: 404, ...noStore });
      if (programmeId) {
        const programme = await query(`SELECT id FROM public.community_programmes WHERE organization_id=$1 AND id=$2 AND archived_at IS NULL`, [auth.organizationId, programmeId]);
        if (!programme.rows[0]) return NextResponse.json({ success: false, error: 'Programme not found' }, { status: 404, ...noStore });
      }
      if (projectId) {
        const project = await query(`SELECT id FROM public.community_projects WHERE organization_id=$1 AND id=$2 AND archived_at IS NULL`, [auth.organizationId, projectId]);
        if (!project.rows[0]) return NextResponse.json({ success: false, error: 'Project not found' }, { status: 404, ...noStore });
      }

      const id = randomUUID();
      const number = `AST-${randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const saved = await client.query(
          `INSERT INTO public.community_assistance
             (organization_id,id,assistance_number,beneficiary_id,programme_id,project_id,title,
              assistance_type,description,requested_amount,currency,requested_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [auth.organizationId, id, number, beneficiaryId, programmeId || null, projectId || null, title, type,
            String(body.description || '').trim() || null, amount, currency, auth.userId]
        );
        await client.query(
          `INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id,details)
           VALUES($1,$2,'assistance.request','beneficiary',$5::uuid,jsonb_build_object('assistance_id',$3::uuid,'assistance_number',$4::text))`,
          [auth.organizationId, auth.userId, id, number, beneficiaryId]
        );
        await client.query('COMMIT');
        return NextResponse.json({ success: true, data: saved.rows[0] }, { status: 201, ...noStore });
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        await client.release();
      }
    });
  } catch (error) {
    console.error('[Community assistance] POST error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not create assistance request' }, { status: 500, ...noStore });
  }
}
