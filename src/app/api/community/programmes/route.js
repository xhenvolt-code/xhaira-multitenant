import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { getPool, query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const statuses = new Set(['draft', 'planned', 'active', 'paused', 'completed', 'cancelled']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const optionalText = (value) => String(value || '').trim() || null;
const validDate = (value) => {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export async function GET(request) {
  const permission = await requirePermission(request, 'community_programmes.view');
  if (permission instanceof NextResponse) return permission;
  const { auth, dataScope } = permission;
  try {
    return await runWithOrganizationContext(auth.organizationId, async () => {
      const params = [auth.organizationId];
      let scope = '';
      if (dataScope !== 'GLOBAL') {
        params.push(auth.userId);
        scope = ` AND (g.created_by=$2 OR g.manager_user_id=$2 OR EXISTS (
          SELECT 1 FROM public.community_programme_officers o
           WHERE o.organization_id=g.organization_id AND o.programme_id=g.id AND o.user_id=$2
        ))`;
      }
      const result = await query(
        `SELECT g.id,g.programme_code,g.name,g.description,g.objectives,g.target_population,
                g.starts_on,g.ends_on,g.manager_user_id,m.name AS manager_name,g.budget_amount,
                g.currency,g.funding_source,g.geographical_coverage,g.status,g.expected_outcomes,
                g.actual_outcomes,g.notes,g.created_at,g.updated_at,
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
          WHERE g.organization_id=$1 AND g.archived_at IS NULL${scope}
          ORDER BY g.created_at DESC`,
        params
      );
      return NextResponse.json({ success: true, data: result.rows }, noStore);
    });
  } catch (error) {
    console.error('[Community programmes] GET error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not load programmes. Confirm migration 996 has been applied.' }, { status: 500, ...noStore });
  }
}

export async function POST(request) {
  const permission = await requirePermission(request, 'community_programmes.create');
  if (permission instanceof NextResponse) return permission;
  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400, ...noStore }); }

  const name = String(body.name || '').trim();
  const status = String(body.status || 'planned');
  const categories = [...new Set(Array.isArray(body.category_ids) ? body.category_ids.map(String) : [])];
  const officers = [...new Set(Array.isArray(body.officer_ids) ? body.officer_ids.map(String) : [])];
  const managerId = String(body.manager_user_id || '');
  const budget = body.budget_amount === '' || body.budget_amount == null ? null : Number(body.budget_amount);
  const currency = String(body.currency || 'UGX').trim().toUpperCase();
  const starts = body.starts_on || null;
  const ends = body.ends_on || null;

  if (!name || name.length > 180) return NextResponse.json({ success: false, error: 'Programme name is required and must be under 180 characters' }, { status: 400, ...noStore });
  if (!statuses.has(status)) return NextResponse.json({ success: false, error: 'Choose a valid programme status' }, { status: 400, ...noStore });
  if (budget !== null && (!Number.isFinite(budget) || budget < 0)) return NextResponse.json({ success: false, error: 'Budget must be zero or greater' }, { status: 400, ...noStore });
  if (!/^[A-Z]{3}$/.test(currency)) return NextResponse.json({ success: false, error: 'Currency must be a three-letter code' }, { status: 400, ...noStore });
  if (!validDate(starts) || !validDate(ends)) return NextResponse.json({ success: false, error: 'Enter valid programme dates' }, { status: 400, ...noStore });
  if (starts && ends && ends < starts) return NextResponse.json({ success: false, error: 'End date must be on or after start date' }, { status: 400, ...noStore });
  if (managerId && !uuid.test(managerId)) return NextResponse.json({ success: false, error: 'Invalid programme manager' }, { status: 400, ...noStore });
  if (categories.length > 50 || categories.some((id) => !uuid.test(id)) || officers.length > 100 || officers.some((id) => !uuid.test(id))) {
    return NextResponse.json({ success: false, error: 'Invalid target categories or programme officers' }, { status: 400, ...noStore });
  }

  const org = permission.auth.organizationId;
  try {
    return await runWithOrganizationContext(org, async () => {
      if (managerId) {
        const manager = await query(`SELECT id FROM public.users WHERE organization_id=$1 AND id=$2 AND COALESCE(is_active,TRUE)`, [org, managerId]);
        if (!manager.rows[0]) return NextResponse.json({ success: false, error: 'Programme manager is unavailable' }, { status: 400, ...noStore });
      }
      if (officers.length) {
        const staff = await query(`SELECT COUNT(*)::int AS count FROM public.users WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND COALESCE(is_active,TRUE)`, [org, officers]);
        if (staff.rows[0].count !== officers.length) return NextResponse.json({ success: false, error: 'One or more assigned officers are unavailable' }, { status: 400, ...noStore });
      }
      if (categories.length) {
        const result = await query(`SELECT COUNT(*)::int AS count FROM public.community_beneficiary_categories WHERE organization_id=$1 AND id=ANY($2::uuid[]) AND is_active`, [org, categories]);
        if (result.rows[0].count !== categories.length) return NextResponse.json({ success: false, error: 'A target beneficiary category is unavailable' }, { status: 400, ...noStore });
      }

      const id = randomUUID();
      const code = String(body.programme_code || `PRG-${randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`).trim().toUpperCase();
      if (!/^[A-Z0-9_-]{2,40}$/.test(code)) return NextResponse.json({ success: false, error: 'Programme code must use 2–40 letters, numbers, dashes or underscores' }, { status: 400, ...noStore });
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        const saved = await client.query(
          `INSERT INTO public.community_programmes
             (organization_id,id,programme_code,name,description,objectives,target_population,
              starts_on,ends_on,manager_user_id,budget_amount,currency,funding_source,
              geographical_coverage,status,expected_outcomes,actual_outcomes,notes,created_by,updated_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8::date,$9::date,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19)
           RETURNING *`,
          [org,id,code,name,optionalText(body.description),optionalText(body.objectives),optionalText(body.target_population),
            starts,ends,managerId||null,budget,currency,optionalText(body.funding_source),optionalText(body.geographical_coverage),
            status,optionalText(body.expected_outcomes),optionalText(body.actual_outcomes),optionalText(body.notes),permission.auth.userId]
        );
        if (categories.length) await client.query(`INSERT INTO public.community_programme_categories(organization_id,programme_id,category_id) SELECT $1,$2,x FROM unnest($3::uuid[]) x`, [org,id,categories]);
        if (officers.length) await client.query(`INSERT INTO public.community_programme_officers(organization_id,programme_id,user_id,assigned_by) SELECT $1,$2,x,$4 FROM unnest($3::uuid[]) x`, [org,id,officers,permission.auth.userId]);
        await client.query(`INSERT INTO public.community_audit_events(organization_id,actor_user_id,action,entity_type,entity_id) VALUES($1,$2,'programme.create','programme',$3)`, [org,permission.auth.userId,id]);
        await client.query('COMMIT');
        return NextResponse.json({ success: true, data: saved.rows[0] }, { status: 201, ...noStore });
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (error.code === '23505') return NextResponse.json({ success: false, error: 'That programme code is already in use' }, { status: 409, ...noStore });
        throw error;
      } finally {
        await client.release();
      }
    });
  } catch (error) {
    console.error('[Community programmes] POST error:', error.message);
    return NextResponse.json({ success: false, error: 'Could not create programme' }, { status: 500, ...noStore });
  }
}
