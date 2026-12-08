import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/permissions.js';
import { query } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';
const noStore={headers:{'Cache-Control':'private, no-store'}};
export async function GET(request){let p=await requirePermission(request,'community_programmes.create');if(p instanceof NextResponse)p=await requirePermission(request,'community_projects.create');if(p instanceof NextResponse)return p;return runWithOrganizationContext(p.auth.organizationId,async()=>{const result=await query(`SELECT id,name,email FROM public.users WHERE organization_id=$1 AND COALESCE(is_active,TRUE)=TRUE ORDER BY name`,[p.auth.organizationId]);return NextResponse.json({success:true,data:result.rows},noStore);});}
