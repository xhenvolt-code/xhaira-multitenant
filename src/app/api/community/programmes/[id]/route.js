import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = new Set(['draft', 'planned', 'active', 'paused', 'completed', 'cancelled']);
const validDate = (value) => {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export async function GET(request, { params }) {
  const permission = await requirePermission(request, 'community_programmes.view');
  if (permission instanceof NextResponse) return permission;
  const { id } = await params;
  if (!uuid.test(id)) return NextResponse.json({ success: false, error: 'Programme not found' }, { status: 404, ...noStore });

  return runWithOrganizationContext(permission.auth.organizationId, async () => {
    const args = [permission.auth.organizationId, id];
    let scope = '';
    if (permission.dataScope !== 'GLOBAL') {
      args.push(permission.auth.userId);
      scope = ` AND (g.created_by=$3 OR g.manager_user_id=$3 OR EXISTS (
        SELECT 1 FROM public.community_programme_officers o
         WHERE o.organization_id=g.organization_id AND o.programme_id=g.id AND o.user_id=$3
      ))`;
    }
    const result = await query(
      `SELECT g.*,m.name AS manager_name,
              (SELECT COUNT(*)::int FROM public.community_programme_enrolments e
                WHERE e.organization_id=g.organization_id AND e.programme_id=g.id
                  AND e.participation_status IN ('active','paused')) AS current_beneficiaries,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name) ORDER BY c.name)
                          FROM public.community_programme_categories pc
                          JOIN public.community_beneficiary_categories c
                            ON c.organization_id=pc.organization_id AND c.id=pc.category_id
                         WHERE pc.organization_id=g.organization_id AND pc.programme_id=g.id),'[]'::jsonb) AS target_categories,
              COALESCE((SELECT jsonb_agg(po.user_id ORDER BY po.user_id)
                          FROM public.community_programme_officers po
                         WHERE po.organization_id=g.organization_id AND po.programme_id=g.id),'[]'::jsonb) AS officer_ids
         FROM public.community_programmes g
         LEFT JOIN public.users m ON m.organization_id=g.organization_id AND m.id=g.manager_user_id
        WHERE g.organization_id=$1 AND g.id=$2 AND g.archived_at IS NULL${scope}`,
      args
    );
    if (!result.rows[0]) return NextResponse.json({ success: false, error: 'Programme not found' }, { status: 404, ...noStore });
    return NextResponse.json({ success: true, data: result.rows[0] }, noStore);
  });
}

export async function PATCH(request, { params }) {
  const permission = await requirePermission(request, 'community_programmes.update');
  if (permission instanceof NextResponse) return permission;
  const { id } = await params;
  if (!uuid.test(id)) return NextResponse.json({ success: false, error: 'Programme not found' }, { status: 404, ...noStore });
  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400, ...noStore }); }

  if (body.category_ids !== undefined && !Array.isArray(body.category_ids)) return NextResponse.json({ success: false, error: 'Target categories must be a list' }, { status: 400, ...noStore });
  if (body.officer_ids !== undefined && !Array.isArray(body.officer_ids)) return NextResponse.json({ success: false, error: 'Assigned officers must be a list' }, { status: 400, ...noStore });
  const categories = body.category_ids === undefined ? null : [...new Set(body.category_ids.map(String))];
  const officers = body.officer_ids === undefined ? null : [...new Set(body.officer_ids.map(String))];
  if (categories?.length > 50 || categories?.some((value) => !uuid.test(value)) || officers?.length > 100 || officers?.some((value) => !uuid.test(value))) {
    return NextResponse.json({ success: false, error: 'Invalid programme categories or officers' }, { status: 400, ...noStore });
  }
  if (body.manager_user_id && !uuid.test(String(body.manager_user_id))) return NextResponse.json({ success: false, error: 'Invalid programme manager' }, { status: 400, ...noStore });
  const name = body.name === undefined ? null : String(body.name).trim();
  const status = body.status === undefined ? null : String(body.status);
  if (name !== null && (!name || name.length > 180)) return NextResponse.json({ success: false, error: 'Programme name is required and must be under 180 characters' }, { status: 400, ...noStore });
  if (status !== null && !statuses.has(status)) return NextResponse.json({ success: false, error: 'Invalid programme status' }, { status: 400, ...noStore });

  return runWithOrganizationContext(permission.auth.organizationId, async () => {
    const existing = await query(
      `SELECT g.*,EXISTS(SELECT 1 FROM public.community_programme_officers o
          WHERE o.organization_id=g.organization_id AND o.programme_id=g.id AND o.user_id=$3) AS assigned_to_user
         FROM public.community_programmes g
        WHERE g.organization_id=$1 AND g.id=$2 AND g.archived_at IS NULL`,
      [permission.auth.organizationId, id, permission.auth.userId]
    );
    const old = existing.rows[0];
    if (!old || (permission.dataScope !== 'GLOBAL' && old.created_by !== permission.auth.userId && old.manager_user_id !== permission.auth.userId && !old.assigned_to_user)) {
      return NextResponse.json({ success: false, error: 'Programme not found' }, { status: 404, ...noStore });
    }

    const starts = body.starts_on === undefined ? old.starts_on : (body.starts_on || null);
    const ends = body.ends_on === undefined ? old.ends_on : (body.ends_on || null);
    if (!validDate(starts) || !validDate(ends)) return NextResponse.json({ success: false, error: 'Enter valid programme dates' }, { status: 400, ...noStore });
    if (starts && ends && String(ends) < String(starts)) return NextResponse.json({ success: false, error: 'End date must be on or after start date' }, { status: 400, ...noStore });
    const budget = body.budget_amount === undefined ? old.budget_amount : (body.budget_amount === '' || body.budget_amount == null ? null : Number(body.budget_amount));
    if (budget !== null && (!Number.isFinite(Number(budget)) || Number(budget) < 0)) return NextResponse.json({ success: false, error: 'Budget must be zero or greater' }, { status: 400, ...noStore });
    const currency = String(body.currency === undefined ? old.currency : body.currency).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return NextResponse.json({ success: false, error: 'Currency must be a three-letter code' }, { status: 400, ...noStore });
    const managerId = body.manager_user_id === undefined ? old.manager_user_id : (body.manager_user_id || null);

    if (managerId) {
      const manager = await query(`SELECT id FROM public.users WHERE organization_id=$1 AND id=$2 AND COALESCE(is_active,TRUE)`, [permission.auth.organizationId, managerId]);
      if (!manager.rows[0]) return NextResponse.json({ success: false, error: 'Programme manager is unavailable' }, { status: 400, ...noStore });
    }
    if (categories?.length) {
      const result = await query(`SELECT COUNT(*)::int AS count FROM public.community_beneficiary_categories WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND is_active`, [permission.auth.organizationId, categories]);
      if (result.rows[0].count !== categories.length) return NextResponse.json({ success: false, error: 'A target category is unavailable' }, { status: 400, ...noStore });
    }
    if (officers?.length) {
      const result = await query(`SELECT COUNT(*)::int AS count FROM public.users WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND COALESCE(is_active,TRUE)`, [permission.auth.organizationId, officers]);
      if (result.rows[0].count !== officers.length) return NextResponse.json({ success: false, error: 'One or more assigned officers are unavailable' }, { status: 400, ...noStore });
    }

    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const saved = await client.query(
        `UPDATE public.community_programmes
            SET name=$3,description=$4,objectives=$5,target_population=$6,starts_on=$7::date,ends_on=$8::date,
                manager_user_id=$9,budget_amount=$10,currency=$11,funding_source=$12,geographical_coverage=$13,
                status=$14,expected_outcomes=$15,actual_outcomes=$16,notes=$17,updated_by=$18,updated_at=NOW()
          WHERE organization_id=$1 AND id=$2 RETURNING *`,
        [permission.auth.organizationId, id, name ?? old.name,
          body.description === undefined ? old.description : (String(body.description || '').trim() || null),
          body.objectives === undefined ? old.objectives : (String(body.objectives || '').trim() || null),
          body.target_population === undefined ? old.target_population : (String(body.target_population || '').trim() || null),
          starts, ends, managerId, budget, currency,
          body.funding_source === undefined ? old.funding_source : (String(body.funding_source || '').trim() || null),
          body.geographical_coverage === undefined ? old.geographical_coverage : (String(body.geographical_coverage || '').trim() || null),
          status ?? old.status,
          body.expected_outcomes === undefined ? old.expected_outcomes : (String(body.expected_outcomes || '').trim() || null),
          body.actual_outcomes === undefined ? old.actual_outcomes : (String(body.actual_outcomes || '').trim() || null),
          body.notes === undefined ? old.notes : (String(body.notes || '').trim() || null), permission.auth.userId]
      );
      if (categories !== null) {
        await client.query(`DELETE FROM public.community_programme_categories WHERE organization_id=$1 AND programme_id=$2`, [permission.auth.organizationId, id]);
        if (categories.length) await client.query(`INSERT INTO public.community_programme_categories(organization_id,programme_id,category_id) SELECT $1,$2,x FROM unnest($3::uuid[]) x`, [permission.auth.organizationId, id, categories]);
      }
      if (officers !== null) {
        await client.query(`DELETE FROM public.community_programme_officers WHERE organization_id=$1 AND programme_id=$2`, [permission.auth.organizationId, id]);
        if (officers.length) await client.query(`INSERT INTO public.community_programme_officers(organization_id,programme_id,user_id,assigned_by) SELECT $1,$2,x,$3 FROM unnest($4::uuid[]) x`, [permission.auth.organizationId, id, permission.auth.userId, officers]);
      }
      await client.query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id) VALUES($1,$2,'programme.update','programme',$3)`, [permission.auth.organizationId, permission.auth.userId, id]);
      await client.query('COMMIT');
      return NextResponse.json({ success: true, data: saved.rows[0] }, noStore);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('[Community programmes] PATCH error:', error.message);
      return NextResponse.json({ success: false, error: 'Could not update programme' }, { status: 500, ...noStore });
    } finally {
      await client.release();
    }
  });
}
